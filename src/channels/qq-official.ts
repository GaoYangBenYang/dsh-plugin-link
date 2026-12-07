/**
 * QQ 官方机器人适配器（q.qq.com 开放平台 v2）。
 *
 * 只用官方 WebSocket 网关与 REST API：AppID/AppSecret 换 AccessToken，
 * Identify 订阅 GROUP_AND_C2C_EVENT，私聊与群 @ 消息通过被动回复发回。
 * 被动回复窗口是 60 分钟 / 私聊 4 次、群 5 次；msg_seq 必须递增，否则会被去重。
 */

import { downloadImage } from '../media.js'
import { shortId } from '../render.js'
import type {
  AdapterCapabilities,
  AdapterStatus,
  ChannelAdapter,
  InboundImage,
  InboundMessage,
  OutboundPeer,
  QqOfficialConfig,
} from '../types.js'

const PROD_REST_BASE = 'https://api.bot.qq.com'
const SANDBOX_REST_BASE = 'https://sandbox.api.sgroup.qq.com'
const TOKEN_ENDPOINTS = ['https://api.bot.qq.com/app/getAppAccessToken', 'https://bots.qq.com/app/getAppAccessToken']

const INTENT_GROUP_AND_C2C = 1 << 25
const PASSIVE_WINDOW_MS = 60 * 60_000
const MAX_SEQ = 65_535

interface GatewayPayload {
  op: number
  d?: any
  s?: number
  t?: string
}

interface TokenState {
  token: string
  expiresAt: number
}

interface ReplyRecord {
  count: number
  expiresAt: number
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 从 message_scene.ext 里取 msg_idx 作为去重键，失败回退消息 id。 */
function dedupeKey(event: any): string {
  const ext: unknown = event?.message_scene?.ext
  if (Array.isArray(ext)) {
    for (const item of ext) {
      const match = /^msg_idx=(.+)$/.exec(String(item))
      if (match !== null) return match[1]
    }
  }
  return text(event?.id) || `${text(event?.group_openid)}:${text(event?.timestamp)}`
}

export class QqOfficialAdapter implements ChannelAdapter {
  readonly channel = 'qq' as const
  readonly capabilities: AdapterCapabilities

  private readonly config: QqOfficialConfig
  private readonly log: (message: string) => void
  private readonly handlers: Array<(message: InboundMessage) => void | Promise<void>> = []
  private readonly replyRecords = new Map<string, ReplyRecord>()
  private readonly sequences = new Map<string, number>()

  private socket: WebSocket | undefined
  private control: AbortController | undefined
  private token: TokenState | undefined
  private sessionId: string | undefined
  private lastSeq: number | null = null
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private backoffMs = 1000
  private closed = false
  private readonly adapterStatus: AdapterStatus = { connected: false, detail: '未启动', lastEventAt: 0 }

  constructor({ config, log }: { config: QqOfficialConfig; log: (message: string) => void }) {
    this.config = config
    this.log = log
    this.capabilities = {
      maxChars: config.maxChars,
      sendIntervalMs: config.sendIntervalMs,
      groups: true,
      images: true,
    }
  }

  onMessage(handler: (message: InboundMessage) => void | Promise<void>): void {
    this.handlers.push(handler)
  }

  status(): AdapterStatus {
    return { ...this.adapterStatus }
  }

  async start(): Promise<void> {
    if (this.config.appId === '' || (this.config.clientSecret === '' && this.config.token === '')) {
      this.adapterStatus.detail = '缺少 appId / clientSecret'
      this.log('QQ 适配器已启用，但缺少 AppID 与 AppSecret，跳过连接')
      return
    }
    this.closed = false
    this.control = new AbortController()
    try {
      await this.openGateway()
    } catch (error) {
      this.adapterStatus.detail = (error as Error).message
      this.log(`QQ 网关连接失败：${(error as Error).message}`)
      this.scheduleReconnect()
    }
  }

  async stop(): Promise<void> {
    this.closed = true
    this.control?.abort()
    this.control = undefined
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer)
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat)
    this.heartbeat = undefined
    if (this.socket !== undefined) {
      try {
        this.socket.close()
      } catch {
        // 卸载时关闭失败不影响后续。
      }
      this.socket = undefined
    }
    this.adapterStatus.connected = false
    this.adapterStatus.detail = '已停止'
  }

  private get restBase(): string {
    return this.config.sandbox ? SANDBOX_REST_BASE : PROD_REST_BASE
  }

  /** 换取 AccessToken；提前 5 分钟刷新，配置里直接给 token 时优先使用。 */
  private async accessToken(force = false): Promise<string> {
    if (!force && this.token !== undefined && Date.now() < this.token.expiresAt - 5 * 60_000) {
      return this.token.token
    }
    if (this.config.token !== '') {
      this.token = { token: this.config.token, expiresAt: Date.now() + 24 * 3600_000 }
      return this.token.token
    }

    let lastError: Error | undefined
    for (const endpoint of TOKEN_ENDPOINTS) {
      try {
        const timeoutSignal = AbortSignal.timeout(20_000)
        const signal = this.control === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, this.control.signal])
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appId: this.config.appId, clientSecret: this.config.clientSecret }),
          signal,
        })
        const payload = await response.json() as { access_token?: unknown; expires_in?: unknown; message?: unknown }
        const token = text(payload.access_token)
        if (!response.ok || token === '') {
          throw new Error(text(payload.message) || `换取 token 失败：HTTP ${response.status}`)
        }
        const seconds = Number(payload.expires_in ?? 7200)
        this.token = { token, expiresAt: Date.now() + (Number.isFinite(seconds) ? seconds : 7200) * 1000 }
        return token
      } catch (error) {
        lastError = error as Error
      }
    }
    throw lastError ?? new Error('换取 QQ AccessToken 失败')
  }

  /** 发一个 REST 请求；401 时刷新 token 重试一次。 */
  private async request(method: string, endpoint: string, body?: unknown, retried = false): Promise<any> {
    const token = await this.accessToken()
    const timeoutSignal = AbortSignal.timeout(20_000)
    const signal = this.control === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, this.control.signal])
    const response = await fetch(`${this.restBase}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `QQBot ${token}`,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
    })
    const raw = await response.text()
    let payload: any = {}
    try {
      payload = raw === '' ? {} : JSON.parse(raw)
    } catch {
      payload = {}
    }
    if (response.status === 401 && !retried) {
      this.token = undefined
      return this.request(method, endpoint, body, true)
    }
    const errorCode = payload?.err_code ?? payload?.code
    if (!response.ok || (errorCode !== undefined && errorCode !== 0)) {
      throw new Error(`QQ API ${method} ${endpoint} 失败：HTTP ${response.status} code=${String(errorCode)} ${text(payload?.message ?? payload?.msg)}`)
    }
    return payload
  }

  private async openGateway(): Promise<void> {
    const token = await this.accessToken()
    const gateway = await this.request('GET', '/gateway')
    const url = text(gateway?.url)
    if (url === '') throw new Error('QQ /gateway 未返回 wss 地址')
    this.connect(url, token)
  }

  private connect(url: string, token: string): void {
    const socket = new WebSocket(url, {
      headers: { Authorization: `QQBot ${token}` },
    } as WebSocketInitLike)
    this.socket = socket

    socket.addEventListener('open', () => {
      this.adapterStatus.detail = '握手已建立'
    })
    socket.addEventListener('message', event => {
      this.onPayload(String((event as MessageEvent).data))
    })
    socket.addEventListener('close', event => {
      this.adapterStatus.connected = false
      this.adapterStatus.detail = `连接关闭（${(event as CloseEvent).code}）`
      if (this.heartbeat !== undefined) clearInterval(this.heartbeat)
      this.heartbeat = undefined
      if (!this.closed) this.scheduleReconnect()
    })
    socket.addEventListener('error', () => {
      this.adapterStatus.detail = '连接错误'
    })
  }

  private scheduleReconnect(): void {
    if (this.closed) return
    const delay = this.backoffMs
    this.backoffMs = Math.min(this.backoffMs * 2, 60_000)
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      void this.openGateway().catch(error => {
        this.adapterStatus.detail = (error as Error).message
        this.log(`QQ 重连失败：${(error as Error).message}`)
        this.scheduleReconnect()
      })
    }, delay)
  }

  private onPayload(raw: string): void {
    let payload: GatewayPayload
    try {
      payload = JSON.parse(raw) as GatewayPayload
    } catch {
      this.log('QQ 网关收到无法解析的负载')
      return
    }
    if (typeof payload.s === 'number') this.lastSeq = payload.s

    switch (payload.op) {
      case 10: {
        const interval = Number(payload.d?.heartbeat_interval ?? 45_000)
        this.startHeartbeat(Number.isFinite(interval) ? interval : 45_000)
        if (this.sessionId !== undefined && this.lastSeq !== null) this.sendResume()
        else void this.sendIdentify()
        break
      }
      case 11:
        break
      case 7:
        this.adapterStatus.detail = '服务端要求重连'
        this.socket?.close()
        break
      case 9: {
        this.adapterStatus.detail = '会话失效'
        if (payload.d !== true) {
          this.sessionId = undefined
          this.lastSeq = null
        }
        this.socket?.close()
        break
      }
      case 0:
        this.dispatch(payload.t, payload.d).catch(error => this.log(`QQ 事件处理失败：${(error as Error).message}`))
        break
      default:
        break
    }
  }

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat)
    this.heartbeat = setInterval(() => {
      this.send({ op: 1, d: this.lastSeq })
    }, intervalMs)
  }

  private async sendIdentify(): Promise<void> {
    const token = await this.accessToken()
    this.send({
      op: 2,
      d: {
        token: `QQBot ${token}`,
        intents: this.config.intents || INTENT_GROUP_AND_C2C,
        shard: [0, 1],
        properties: { $os: process.platform, $browser: 'dsh-plugin-link', $device: 'dsh-plugin-link' },
      },
    })
  }

  private sendResume(): void {
    void this.accessToken().then(token => {
      this.send({
        op: 6,
        d: { token: `QQBot ${token}`, session_id: this.sessionId, seq: this.lastSeq },
      })
    })
  }

  private send(payload: unknown): void {
    if (this.socket === undefined || this.socket.readyState !== 1) return
    try {
      this.socket.send(JSON.stringify(payload))
    } catch (error) {
      this.log(`QQ 发送网关负载失败：${(error as Error).message}`)
    }
  }

  private async dispatch(type: string | undefined, data: any): Promise<void> {
    if (this.closed) return
    if (type === 'READY') {
      this.sessionId = text(data?.session_id)
      this.adapterStatus.connected = true
      this.adapterStatus.detail = '已就绪'
      this.backoffMs = 1000
      this.log(`QQ 网关已就绪，session=${shortId(this.sessionId ?? '')}`)
      return
    }
    if (type === 'RESUMED') {
      this.adapterStatus.connected = true
      this.adapterStatus.detail = '已恢复'
      this.backoffMs = 1000
      return
    }
    if (type === 'C2C_MESSAGE_CREATE') {
      await this.onC2C(data)
      return
    }
    if (type === 'GROUP_AT_MESSAGE_CREATE') {
      await this.onGroup(data)
    }
  }

  private async onC2C(event: any): Promise<void> {
    const openid = text(event?.author?.user_openid) || text(event?.author?.id)
    if (openid === '') return
    await this.emit({
      channel: this.channel,
      account: this.config.appId,
      messageId: dedupeKey(event),
      peer: { kind: 'private', id: openid },
      userId: openid,
      userName: text(event?.author?.username),
      text: text(event?.content).trim(),
      images: await this.images(event?.attachments),
      mentionSelf: true,
      replyTo: text(event?.id),
    })
  }

  private async onGroup(event: any): Promise<void> {
    const groupId = text(event?.group_openid)
    const memberId = text(event?.author?.member_openid) || text(event?.author?.id)
    if (groupId === '' || memberId === '') return
    await this.emit({
      channel: this.channel,
      account: this.config.appId,
      messageId: dedupeKey(event),
      peer: { kind: 'group', id: groupId },
      userId: memberId,
      userName: text(event?.author?.username),
      text: text(event?.content).trim(),
      images: await this.images(event?.attachments),
      mentionSelf: true,
      replyTo: text(event?.id),
    })
  }

  private async emit(message: InboundMessage): Promise<void> {
    if (this.closed) return
    this.adapterStatus.lastEventAt = Date.now()
    this.log(`QQ 收到 ${message.peer.kind === 'group' ? '群' : '私聊'}消息：${shortId(message.userId)}`)
    for (const handler of this.handlers) await handler(message)
  }

  private async images(attachments: unknown): Promise<InboundImage[]> {
    const list = Array.isArray(attachments) ? attachments : []
    const images: InboundImage[] = []
    for (const item of list.slice(0, 4)) {
      const contentType = text((item as any)?.content_type)
      const url = text((item as any)?.url)
      if (!contentType.startsWith('image/') || url === '') continue
      try {
        images.push(await downloadImage(url))
      } catch (error) {
        this.log(`QQ 图片下载失败：${(error as Error).message}`)
      }
    }
    return images
  }

  /** 被动回复名额：同一 msg_id 超过次数后降级为主动消息。 */
  private takeReplySlot(msgId: string): boolean {
    const now = Date.now()
    for (const [key, record] of this.replyRecords) {
      if (record.expiresAt <= now) this.replyRecords.delete(key)
    }
    const record = this.replyRecords.get(msgId)
    if (record !== undefined && record.count >= this.config.passiveReplyLimit) return false
    if (record === undefined) {
      this.replyRecords.set(msgId, { count: 1, expiresAt: now + PASSIVE_WINDOW_MS })
    } else {
      record.count += 1
    }
    return true
  }

  private nextSequence(peer: OutboundPeer): number {
    const key = `${peer.kind}:${peer.id}`
    const current = this.sequences.get(key) ?? 0
    const next = current >= MAX_SEQ ? 1 : current + 1
    this.sequences.set(key, next)
    return next
  }

  async sendText(peer: OutboundPeer, content: string): Promise<void> {
    if (this.closed) throw new Error('QQ 适配器已停止')
    const endpoint = peer.kind === 'group'
      ? `/v2/groups/${encodeURIComponent(peer.id)}/messages`
      : `/v2/users/${encodeURIComponent(peer.userId || peer.id)}/messages`
    const body: Record<string, unknown> = { content, msg_type: 0 }
    if (peer.replyTo !== undefined && peer.replyTo !== '' && this.takeReplySlot(peer.replyTo)) {
      body.msg_id = peer.replyTo
      body.msg_seq = this.nextSequence(peer)
    }
    await this.request('POST', endpoint, body)
  }

  /** 输入中状态：官方用 msg_type=6；失败不影响主流程。 */
  async sendTyping(peer: OutboundPeer, active: boolean): Promise<void> {
    if (!active || peer.replyTo === undefined) return
    try {
      const endpoint = peer.kind === 'group'
        ? `/v2/groups/${encodeURIComponent(peer.id)}/messages`
        : `/v2/users/${encodeURIComponent(peer.userId || peer.id)}/messages`
      await this.request('POST', endpoint, {
        content: '',
        msg_type: 6,
        msg_id: peer.replyTo,
        msg_seq: this.nextSequence(peer),
      })
    } catch {
      // 输入中只是提示，忽略失败。
    }
  }
}

/** undici WebSocket 的扩展握手参数；DOM 类型未声明。 */
interface WebSocketInitLike {
  headers?: Record<string, string>
}

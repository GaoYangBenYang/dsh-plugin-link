/**
 * 微信适配器：腾讯 iLink / ClawBot 长轮询。
 *
 * 全部请求都是出站 HTTPS，不需要公网 IP 或额外客户端。首次启动若无 token，
 * 会取二维码并写成 SVG 供手机扫描；确认后 token 与 baseurl 落进状态文件。
 * iLink 目前只支持私聊，群聊能力标记为 false。
 */

import { createDecipheriv, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadImage, parseAesKey, sniffMediaType } from '../media.js'
import { shortId } from '../render.js'
import type {
  AdapterCapabilities,
  AdapterStatus,
  ChannelAdapter,
  LinkConfig,
  InboundImage,
  InboundMessage,
  OutboundPeer,
} from '../types.js'
import type { Store } from '../store.js'

const require = createRequire(import.meta.url)

/** 从当前模块向上找 vendor/qrcode.cjs，兼容 dist 与 build 两种输出布局。 */
function loadQrFactory(): QrCodeFactory {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, 'vendor', 'qrcode.cjs')
    if (fs.existsSync(candidate)) return require(candidate) as QrCodeFactory
    dir = path.dirname(dir)
  }
  throw new Error('找不到 vendor/qrcode.cjs')
}

const qrcode = loadQrFactory()

const CDN_BASE = 'https://novac2c.cdn.weixin.qq.com/c2c'
const APP_CLIENT_VERSION = String((2 << 16) | (4 << 8) | 6)
const RATE_LIMIT_RET = -2
const TOKEN_INVALID_RET = -14

interface QrCodeInstance {
  addData(data: string): void
  make(): void
  getModuleCount(): number
  isDark(row: number, column: number): boolean
}
type QrCodeFactory = (typeNumber: number, errorCorrectionLevel: string) => QrCodeInstance

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** 把 qrcode-generator 的模块矩阵画成 SVG。 */
export function qrSvg(input: string, { scale = 6, margin = 4 } = {}): string {
  const qr = qrcode(0, 'M')
  qr.addData(String(input))
  qr.make()
  const count = qr.getModuleCount()
  const size = (count + margin * 2) * scale
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`]
  parts.push(`<rect width="${size}" height="${size}" fill="#fff"/>`)
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (!qr.isDark(row, column)) continue
      const x = (column + margin) * scale
      const y = (row + margin) * scale
      parts.push(`<rect x="${x}" y="${y}" width="${scale}" height="${scale}" fill="#000"/>`)
    }
  }
  parts.push('</svg>')
  return parts.join('')
}

function normalizeBaseUrl(value: unknown): string {
  const text = String(value ?? '').trim().replace(/\/+$/, '')
  if (text === '') return ''
  return /^https?:\/\//i.test(text) ? text : `https://${text}`
}

function decryptAes(buffer: Buffer, key: Buffer): Buffer {
  try {
    const decipher = createDecipheriv('aes-128-ecb', key, null)
    decipher.setAutoPadding(true)
    return Buffer.concat([decipher.update(buffer), decipher.final()])
  } catch {
    const decipher = createDecipheriv('aes-128-ecb', key, null)
    decipher.setAutoPadding(false)
    return Buffer.concat([decipher.update(buffer), decipher.final()])
  }
}

export class WeixinAdapter implements ChannelAdapter {
  readonly channel = 'weixin' as const
  readonly capabilities: AdapterCapabilities

  private readonly config: LinkConfig['weixin']
  private readonly store: Store
  private readonly log: (message: string) => void
  private readonly stateDir: string
  private readonly handlers: Array<(message: InboundMessage) => void | Promise<void>> = []
  private readonly adapterStatus: AdapterStatus = { connected: false, detail: '未启动', lastEventAt: 0 }

  private closed = false
  private polling = false
  private control: AbortController | undefined
  private buf = ''
  private token = ''
  private baseUrl = ''
  private account = 'weixin'

  constructor({ config, store, log, stateDir }: { config: LinkConfig; store: Store; log: (message: string) => void; stateDir: string }) {
    this.config = config.weixin
    this.store = store
    this.log = log
    this.stateDir = stateDir
    this.baseUrl = config.weixin.baseUrl
    this.capabilities = {
      maxChars: 1800,
      sendIntervalMs: config.weixin.sendIntervalMs,
      groups: false,
      images: true,
    }
  }

  onMessage(handler: (message: InboundMessage) => void | Promise<void>): void {
    this.handlers.push(handler)
  }

  status(): AdapterStatus {
    return { ...this.adapterStatus }
  }

  private headers(auth: boolean): Record<string, string> {
    const uin = Buffer.from(String(Math.floor(Math.random() * 0x1_0000_0000))).toString('base64')
    return {
      'Content-Type': 'application/json',
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': uin,
      'iLink-App-Id': 'bot',
      'iLink-App-ClientVersion': APP_CLIENT_VERSION,
      ...(auth ? { Authorization: `Bearer ${this.token}` } : {}),
    }
  }

  private baseInfo(): Record<string, string> {
    return { channel_version: this.config.appVersion, bot_agent: this.config.botAgent }
  }

  private async request(
    method: string,
    endpoint: string,
    body?: unknown,
    { auth = true, timeoutMs = 20_000, baseUrl = this.baseUrl }: { auth?: boolean; timeoutMs?: number; baseUrl?: string } = {},
  ): Promise<any> {
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const signal = this.control === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, this.control.signal])
    const response = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: this.headers(auth),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
    })
    const raw = await response.text()
    let payload: any
    try {
      payload = raw === '' ? {} : JSON.parse(raw)
    } catch {
      throw new Error(`iLink 返回非 JSON（HTTP ${response.status}）`)
    }
    if (!response.ok) {
      throw new Error(`iLink HTTP ${response.status}${payload?.errmsg ? `：${payload.errmsg}` : ''}`)
    }
    return payload
  }

  async start(): Promise<void> {
    this.closed = false
    this.control = new AbortController()
    const saved = this.store.bot('weixin')
    this.token = this.config.token || saved?.token || ''
    this.baseUrl = normalizeBaseUrl(saved?.baseUrl) || normalizeBaseUrl(this.config.baseUrl)
    this.account = saved?.ilinkBotId ?? 'weixin'
    // 游标是 opaque 上下文，重启后沿用上次的位置，避免丢掉停机期间排队的消息。
    this.buf = typeof saved?.getUpdatesBuf === 'string' ? saved.getUpdatesBuf : ''

    if (this.token === '') {
      // 二维码会过期：未扫码时循环刷新，保证用户随时打开文件都能扫到可用的码。
      while (!this.closed) {
        const ok = await this.login()
        if (ok) break
        if (this.closed) return
        this.adapterStatus.detail = '二维码已过期，30 秒后重新生成'
        await sleep(30_000)
      }
      if (this.token === '') return
    }
    this.adapterStatus.detail = '已登录，开始轮询'
    void this.pollLoop()
  }

  async stop(): Promise<void> {
    this.closed = true
    this.control?.abort()
    this.control = undefined
    this.adapterStatus.connected = false
    this.adapterStatus.detail = '已停止'
  }

  /** 若另一个实例已完成扫码，直接采用磁盘上的 token，避免重复生成二维码。 */
  private adoptSavedToken(): boolean {
    const saved = this.store.refreshBot('weixin')
    if (saved?.token === undefined || saved.token === '') return false
    this.token = saved.token
    this.baseUrl = normalizeBaseUrl(saved.baseUrl) || this.baseUrl
    this.account = saved.ilinkBotId ?? this.account
    return true
  }

  /** 扫码登录：写二维码 SVG，轮询状态直到确认或超时。 */
  private async login(): Promise<boolean> {
    if (this.adoptSavedToken()) return true
    try {
      const created = await this.request('POST', '/ilink/bot/get_bot_qrcode?bot_type=3', {
        local_token_list: [],
        base_info: this.baseInfo(),
      }, { auth: false, timeoutMs: 20_000 })
      const qrToken: unknown = created.qrcode
      const content: unknown = created.qrcode_img_content
      if (typeof qrToken !== 'string' || typeof content !== 'string') {
        this.log('微信扫码响应缺少 qrcode/qrcode_img_content')
        return false
      }
      const svgPath = path.join(this.stateDir, 'wechat-qr.svg')
      fs.mkdirSync(this.stateDir, { recursive: true })
      fs.writeFileSync(svgPath, qrSvg(content), 'utf8')
      fs.writeFileSync(path.join(this.stateDir, 'wechat-qr.txt'), content, 'utf8')
      this.log(`请用手机微信扫描二维码：${svgPath}（${Math.round(this.config.qrTimeoutMs / 1000)} 秒内有效）`)

      const deadline = Date.now() + this.config.qrTimeoutMs
      while (!this.closed && Date.now() < deadline) {
        await sleep(2000)
        if (this.closed) return false
        if (this.adoptSavedToken()) {
          this.log('检测到其它实例已保存 token，改用该凭据')
          return true
        }
        let status: any
        try {
          status = await this.request(
            'GET',
            `/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrToken)}`,
            undefined,
            { auth: false, timeoutMs: 15_000 },
          )
        } catch (error) {
          this.log(`查询扫码状态失败，继续重试：${(error as Error).message}`)
          continue
        }
        if (this.closed) return false
        switch (status.status) {
          case 'confirmed': {
            const token = String(status.bot_token ?? '')
            if (token === '') {
              this.log('扫码已确认但未返回 bot_token')
              return false
            }
            if (this.closed) return false
            this.token = token
            this.baseUrl = normalizeBaseUrl(status.baseurl) || this.baseUrl
            this.account = String(status.ilink_bot_id ?? 'weixin')
            this.store.setBot('weixin', {
              token,
              baseUrl: this.baseUrl,
              ilinkBotId: this.account,
              ilinkUserId: String(status.ilink_user_id ?? ''),
              confirmedAt: new Date().toISOString(),
            })
            this.log('微信扫码登录成功')
            return true
          }
          case 'scaned_but_redirect': {
            const redirected = normalizeBaseUrl(status.redirect_host)
            if (redirected !== '') this.baseUrl = redirected
            break
          }
          case 'need_verifycode':
            this.log('微信要求输入配对数字，当前版本未实现该交互，请重新扫码')
            return false
          case 'verify_code_blocked':
            this.log('微信配对数字错误次数过多，请稍后重新扫码')
            return false
          case 'expired':
            this.log('微信二维码已过期，请重启插件重新扫码')
            return false
          default:
            break
        }
      }
      this.log('微信扫码等待超时')
      return false
    } catch (error) {
      this.log(`微信扫码登录失败：${(error as Error).message}`)
      return false
    }
  }

  /** 长轮询收消息，断线后退避重试。 */
  private async pollLoop(): Promise<void> {
    if (this.polling) return
    this.polling = true
    const timeoutMs = (this.config.pollTimeoutSec + 5) * 1000
    while (!this.closed) {
      try {
        const payload = await this.request('POST', '/ilink/bot/getupdates', {
          get_updates_buf: this.buf,
          base_info: this.baseInfo(),
        }, { timeoutMs })
        if (this.closed) break
        // 协议里 ret 与 errcode 任一非 0 都视为失败，别只看 ret。
        const ret: unknown = payload.ret
        const errcode: unknown = payload.errcode
        const failure: unknown = ret !== undefined && ret !== 0
          ? ret
          : errcode !== undefined && errcode !== 0 ? errcode : undefined
        if (failure !== undefined) {
          if (failure === TOKEN_INVALID_RET) {
            this.log('微信 token 已失效，需要重新扫码')
            this.token = ''
            this.buf = ''
            this.store.setBot('weixin', { token: '', getUpdatesBuf: '' })
            this.adapterStatus.detail = 'token 失效'
            break
          }
          if (failure === RATE_LIMIT_RET) {
            await sleep(3000)
            continue
          }
          throw new Error(`getupdates ret=${String(failure)} ${String(payload.errmsg ?? '')}`)
        }
        const nextBuf = typeof payload.get_updates_buf === 'string' ? payload.get_updates_buf : ''
        if (nextBuf !== '' && nextBuf !== this.buf) {
          this.buf = nextBuf
          this.persistBuf()
        }
        this.adapterStatus.connected = true
        this.adapterStatus.detail = '轮询中'
        this.adapterStatus.lastPollAt = Date.now()
        this.adapterStatus.pollCount = (this.adapterStatus.pollCount ?? 0) + 1
        this.adapterStatus.lastError = undefined
        const messages: unknown[] = Array.isArray(payload.msgs) ? payload.msgs : []
        if (messages.length > 0) this.log(`微信长轮询返回 ${messages.length} 条消息`)
        for (const message of messages) await this.handleMessage(message as any)
      } catch (error) {
        if (this.closed) break
        if ((error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError') continue
        const message = (error as Error).message
        this.adapterStatus.connected = false
        this.adapterStatus.detail = message
        this.adapterStatus.lastError = message
        this.log(`微信轮询失败：${message}`)
        await sleep(3000)
      }
    }
    this.polling = false
    if (!this.closed && this.token === '') this.adapterStatus.detail = '需要重新扫码登录'
  }

  /** 持久化 get_updates_buf；写失败不打断轮询。 */
  private persistBuf(): void {
    try {
      this.store.setBot('weixin', { getUpdatesBuf: this.buf })
    } catch (error) {
      this.log(`微信游标写入失败：${(error as Error).message}`)
    }
  }

  private async handleMessage(msg: any): Promise<void> {
    if (this.closed) return
    const to = String(msg?.to_user_id ?? '')
    if (!to.endsWith('@im.bot')) {
      // 静默丢弃会让「消息到了但没反应」无法排查，至少留一条脱敏日志。
      this.log(`微信消息目标不是本 bot（to=${shortId(to)}），已忽略`)
      return
    }
    const from = String(msg.from_user_id ?? '')
    if (from === '') {
      this.log('微信消息缺少 from_user_id，已忽略')
      return
    }

    let content = ''
    const imageItems: any[] = []
    for (const item of Array.isArray(msg.item_list) ? msg.item_list : []) {
      if (item.type === 1) content += String(item.text_item?.text ?? '')
      else if (item.type === 2) imageItems.push(item.image_item)
      else if (item.type === 3) content += String(item.voice_item?.text ?? '')
    }

    const images: InboundImage[] = []
    for (const item of imageItems.slice(0, 4)) {
      try {
        const image = await this.downloadImageItem(item)
        if (image !== undefined) images.push(image)
      } catch (error) {
        this.log(`微信图片处理失败：${(error as Error).message}`)
      }
    }

    const message: InboundMessage = {
      channel: this.channel,
      account: this.account,
      messageId: String(msg.message_id ?? msg.client_id ?? `${from}:${Date.now()}`),
      peer: { kind: 'private', id: from },
      userId: from,
      userName: String(msg.from_user_name ?? ''),
      text: content.trim(),
      images,
      mentionSelf: true,
      ...(typeof msg.context_token === 'string' ? { contextToken: msg.context_token } : {}),
      replyTo: String(msg.message_id ?? ''),
    }
    this.adapterStatus.lastEventAt = Date.now()
    this.log(`微信收到消息：${shortId(from)}`)
    for (const handler of this.handlers) await handler(message)
  }

  /** 下载并解密一条图片消息。 */
  private async downloadImageItem(item: any): Promise<InboundImage | undefined> {
    const media = item?.media ?? {}
    let url = ''
    if (typeof media.full_url === 'string' && media.full_url !== '') url = media.full_url
    else if (typeof media.encrypt_query_param === 'string' && media.encrypt_query_param !== '') {
      url = `${CDN_BASE}/download?encrypted_query_param=${encodeURIComponent(media.encrypt_query_param)}`
    }
    if (url === '') return undefined

    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`CDN HTTP ${response.status}`)
    let buffer: Buffer = Buffer.from(await response.arrayBuffer())

    const key = parseAesKey(item?.aeskey ?? media.aes_key)
    if (key !== undefined) buffer = decryptAes(buffer, key)

    const mediaType = sniffMediaType(buffer)
    if (mediaType === undefined) throw new Error('不支持的图片格式')
    return { mediaType, data: buffer.toString('base64'), name: 'wechat-image' }
  }

  async sendText(peer: OutboundPeer, text: string): Promise<void> {
    const msg: Record<string, unknown> = {
      from_user_id: '',
      to_user_id: peer.id,
      client_id: randomUUID(),
      message_type: 2,
      message_state: 2,
      item_list: [{ type: 1, text_item: { text } }],
      ...(peer.contextToken !== undefined ? { context_token: peer.contextToken } : {}),
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const payload = await this.request('POST', '/ilink/bot/sendmessage', { msg, base_info: this.baseInfo() })
      const ret: unknown = payload.ret
      if (ret === undefined || ret === 0) return
      if (ret === RATE_LIMIT_RET) {
        await sleep(Math.min(2 ** attempt, 16) * 1000)
        continue
      }
      if (ret === TOKEN_INVALID_RET) {
        this.token = ''
        this.adapterStatus.detail = 'token 失效'
        throw new Error('微信 token 失效，请重新扫码')
      }
      throw new Error(`sendmessage ret=${String(ret)} ${String(payload.errmsg ?? '')}`)
    }
    throw new Error('微信发送被限流，重试后仍失败')
  }
}

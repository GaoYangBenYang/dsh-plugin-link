/**
 * Channel Bridge：渠道无关的消息路由与会话生命周期。
 *
 * 适配器只负责把平台消息归一化成 InboundMessage、把文本发出去；这里统一处理
 * 去重、权限、排队、会话映射、回合收集、分片与审批/提问转发。
 */

import { randomUUID } from 'node:crypto'
import type {
  AdapterCapabilities,
  AgentLike,
  ApprovalOutcome,
  ApprovalRequestLike,
  AskUserQuestionAnswer,
  AskUserQuestionItem,
  AskUserQuestionRequestLike,
  ChannelAdapter,
  ChannelName,
  LinkConfig,
  DshContext,
  InboundMessage,
  OutboundPeer,
  PeerRecord,
  PeerRef,
  PushRequest,
  PushResult,
  SessionCreationTarget,
  SessionEventLike,
  SessionLike,
} from './types.js'
import type { Store } from './store.js'
import type { Security } from './security.js'
import { splitText, stripMarkdown, progressDetail, effectSummary, formatDuration, shortId } from './render.js'

const COMMANDS = ['/help', '/new', '/stop', '/status', '/approve'] as const

interface ParsedCommand {
  name: string
  args: string
}

interface PendingTurn {
  requestId: string
  sessionId: string
  admitted: boolean
  turn: number | undefined
  buffer: string[]
  startedAt: number
  resolve: (outcome: TurnOutcome) => void
  timer: ReturnType<typeof setTimeout> | undefined
}

type TurnOutcome = { timedOut?: true; text?: string }

interface Interaction {
  kind: 'approval' | 'question'
  timer: ReturnType<typeof setTimeout>
  resolve: (value: unknown) => void
  parse: (answer: string) => unknown
}

/** 一轮里的一步工具动作，带结果效果；通知里逐步列出。 */
interface NotifyStep {
  index: number
  callId: string
  name: string
  action: string
  status: 'running' | 'done' | 'failed'
  effect: string | undefined
  startedAt: number
}

/** 非聊天会话的自动通知状态。 */
interface SessionNotifyState {
  turn: number
  startedAt: number
  lastProgressAt: number
  lastText: string
  title: string | undefined
  completionTurn: number | undefined
  /** 子代理会话只发生命周期通知，不单独推进度。 */
  subagent: boolean
  parentId: string | undefined
  /** 子代理 descriptor 里的任务标签。 */
  label: string | undefined
  startNotified: boolean
  /** 本轮所有步骤；已发送的完成步骤会移除，运行中的保留。 */
  steps: NotifyStep[]
  stepSeq: number
}

interface PeerState {
  key: string
  channel: ChannelName
  account: string
  peer: PeerRef
  userId: string
  userName: string
  sessionId: string | undefined
  contextToken: string | undefined
  replyTo: string | undefined
  queue: InboundMessage[]
  draining: boolean
  pending: PendingTurn | undefined
  rate: number[]
  lastProgressAt: number
}

export interface BridgeOptions {
  ctx: DshContext
  config: LinkConfig
  store: Store
  security: Security
  log: (message: string) => void
  /** 解析新会话的创建目标（工区或 cwd）；undefined 表示使用 DSH 默认目录。 */
  resolveSessionTarget?: () => Promise<SessionCreationTarget | undefined>
  /** 把会话 cwd 显示成工区名；默认取路径最后一段。 */
  workspaceLabel?: (cwd: string | undefined) => string
  /** 同步读取已有会话标题；session/title 事件可能在插件加载前就发生过。 */
  resolveSessionTitle?: (session: SessionLike) => string | undefined
}

function parseCommand(text: string): ParsedCommand | undefined {
  const match = /^\/([a-zA-Z]+)(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(String(text ?? '').trim())
  if (match === null) return undefined
  return { name: `/${match[1].toLowerCase()}`, args: (match[2] ?? '').trim() }
}

function isAllow(text: string): boolean {
  const value = String(text ?? '').trim().replace(/[。.!！,，、\s]+$/u, '')
  return /^(允许|同意|可以|批准|是|好|行|y|yes|ok|allow|1)$/i.test(value)
}

function isDeny(text: string): boolean {
  const value = String(text ?? '').trim().replace(/[。.!！,，、\s]+$/u, '')
  return /^(拒绝|不允许|不可以|不行|否|不|n|no|reject|deny|0)$/i.test(value)
}

/** 取事件里的 Session id；当前 DSH 用 `agent.id`，旧结构是 `agent.session.id`。 */
function agentSessionId(agent: AgentLike | undefined): string | undefined {
  if (agent === undefined) return undefined
  if (typeof agent.id === 'string' && agent.id !== '') return agent.id
  const legacy = agent.session?.id
  return typeof legacy === 'string' && legacy !== '' ? legacy : undefined
}

/** 脱敏的 peer 标识，只用于回执与错误提示。 */
function maskPeer(record: PeerRecord): string {
  return shortId(record.userId ?? record.peerId ?? '', 6)
}

/** 推送目标匹配：完整 id、长度 ≥4 的唯一前缀，或脱敏形式。 */
function matchesPeer(record: PeerRecord, query: string): boolean {
  const ids = [record.userId, record.peerId].filter((id): id is string => typeof id === 'string' && id !== '')
  return ids.some(id => {
    const lower = id.toLowerCase()
    if (lower === query) return true
    if (query.length >= 4 && lower.startsWith(query)) return true
    return shortId(id, 6).toLowerCase() === query
  })
}

export class Bridge {
  private readonly adapters = new Map<ChannelName, ChannelAdapter>()
  private readonly states = new Map<string, PeerState>()
  private readonly sessionIndex = new Map<string, string>()
  private readonly interactions = new Map<string, Interaction>()
  private readonly disposers: Array<() => void> = []
  private readonly startedAt = Date.now()
  /** 主动推送的限流时间戳，按 peer 键记录。 */
  private readonly pushRate = new Map<string, number[]>()
  /** 非聊天会话的进度/完成通知状态。 */
  private readonly notifyStates = new Map<string, SessionNotifyState>()
  /** session/title 可能早于 turn/start 到达，单独缓存，避免标题被丢掉。 */
  private readonly sessionTitles = new Map<string, string>()
  /** 父会话 → 正在运行的子代理 id 集合。 */
  private readonly activeSubagents = new Map<string, Set<string>>()
  /** 父会话本轮累计启动的子代理数。 */
  private readonly parentSubagentTotals = new Map<string, number>()
  private notifyErrorLogged = false
  private notifySent = 0
  private notifyLastAt = 0
  private notifyLastError: string | undefined
  private disposed = false

  constructor(private readonly options: BridgeOptions) {}

  private get ctx(): DshContext {
    return this.options.ctx
  }

  private get config(): LinkConfig {
    return this.options.config
  }

  private get store(): Store {
    return this.options.store
  }

  private get security(): Security {
    return this.options.security
  }

  private get log(): (message: string) => void {
    return this.options.log
  }

  start(adapters: ChannelAdapter[]): void {
    this.disposed = false
    this.disposers.push(this.ctx.on('session/event', (session: SessionLike, event: SessionEventLike) => this.onSessionEvent(session, event)))
    // 聊天侧必须先于桌面客户端的转发 answerer 拿到审批/提问，否则桌面先 claim，
    // 微信/QQ 永远收不到提示（人不在电脑前就会一直卡到超时）。
    this.disposers.push(this.ctx.on(
      'approval/request',
      (request: ApprovalRequestLike, next: () => Promise<ApprovalOutcome>) => this.onApproval(request, next),
      { global: true, prepend: true },
    ))
    this.disposers.push(this.ctx.on(
      'user-questions/request',
      (request: AskUserQuestionRequestLike, next: () => Promise<AskUserQuestionAnswer>) => this.onQuestion(request, next),
      { global: true, prepend: true },
    ))

    for (const adapter of adapters) this.attachAdapter(adapter)
    const enabled = [...this.adapters.keys()]
    this.log(`已启动，渠道：${enabled.length === 0 ? '无' : enabled.join(', ')}`)
  }

  /** 注册并启动一个适配器；消息统一进入 Bridge 的权限与排队流程。 */
  private attachAdapter(adapter: ChannelAdapter): void {
    this.adapters.set(adapter.channel, adapter)
    adapter.onMessage(message => {
      void this.handle(message).catch(error => this.log(`处理 ${adapter.channel} 消息失败：${(error as Error).message}`))
    })
    void adapter.start().catch(error => this.log(`${adapter.channel} 适配器启动失败：${(error as Error).message}`))
  }

  /** 面板保存配置或重置登录后，用新实例热替换某个渠道。 */
  async setAdapter(adapter: ChannelAdapter): Promise<void> {
    const previous = this.adapters.get(adapter.channel)
    if (previous !== undefined && previous !== adapter) {
      this.adapters.delete(adapter.channel)
      try {
        await previous.stop()
      } catch (error) {
        this.log(`${adapter.channel} 旧适配器停止失败：${(error as Error).message}`)
      }
    }
    this.attachAdapter(adapter)
  }

  listAdapters(): ChannelAdapter[] {
    return [...this.adapters.values()]
  }

  async stop(): Promise<void> {
    this.disposed = true
    for (const adapter of this.adapters.values()) {
      try {
        await adapter.stop()
      } catch (error) {
        this.log(`${adapter.channel} 停止失败：${(error as Error).message}`)
      }
    }
    for (const state of this.states.values()) {
      if (state.pending?.timer !== undefined) clearTimeout(state.pending.timer)
    }
    for (const dispose of this.disposers) dispose()
    this.store.close()
  }

  /** 平台消息的会话键：群聊按「群 + 人」，私聊按人。 */
  private keyOf(message: InboundMessage): string {
    const scope = message.peer.kind === 'group' ? `${message.peer.id}:${message.userId}` : 'dm'
    return `${message.channel}:${message.account}:${scope}`
  }

  private stateOf(message: InboundMessage): PeerState {
    const key = this.keyOf(message)
    const saved = this.store.peer(key)
    let state = this.states.get(key)
    if (state === undefined) {
      state = {
        key,
        channel: message.channel,
        account: message.account,
        peer: message.peer,
        userId: String(message.userId),
        userName: message.userName ?? '',
        sessionId: saved?.sessionId,
        contextToken: saved?.contextToken,
        replyTo: undefined,
        queue: [],
        draining: false,
        pending: undefined,
        rate: [],
        lastProgressAt: 0,
      }
      this.states.set(key, state)
      if (state.sessionId !== undefined && state.sessionId !== '') this.sessionIndex.set(state.sessionId, key)
    } else {
      state.peer = message.peer
      state.userName = message.userName ?? state.userName
    }
    if (message.contextToken !== undefined) state.contextToken = message.contextToken
    if (message.replyTo !== undefined) state.replyTo = message.replyTo
    this.rememberPeer(state, message)
    return state
  }

  /** 把 peer 身份与微信 context_token 落盘，供重启后的主动推送使用。 */
  private rememberPeer(state: PeerState, message: InboundMessage): void {
    const saved = this.store.peer(state.key)
    const patch: Partial<PeerRecord> = {
      lastAt: Date.now(),
      peerKind: message.peer.kind,
      peerId: message.peer.id,
      userId: String(message.userId),
    }
    if (message.userName !== '') patch.userName = message.userName
    if (message.contextToken !== undefined && saved?.contextToken !== message.contextToken) {
      patch.contextToken = message.contextToken
      patch.contextTokenAt = Date.now()
    }
    this.store.setPeer(state.key, patch)
  }

  async handle(message: InboundMessage): Promise<void> {
    if (this.disposed) return
    const text = String(message.text ?? '').trim()
    if (!this.store.markSeen(`${message.channel}:${message.messageId}`)) return

    const state = this.stateOf(message)
    let role = this.security.roleOf(message)
    if (role.role === 'none' && this.security.claimBootstrapOwner(message)) {
      role = { role: 'owner', reason: 'bootstrap' }
      await this.sendText(state, '已把你设为这个机器人的管理员。接下来直接发消息即可，/help 查看命令。')
    }

    const interaction = this.interactions.get(state.key)
    if (interaction !== undefined && role.role !== 'none') {
      // 审批期间收到无关消息时不要误判成「拒绝」，先提示正确回复。
      if (interaction.kind === 'approval' && !isAllow(text) && !isDeny(text)) {
        await this.sendText(state, '审批还在等你：请回复「允许」或「拒绝」。')
        return
      }
      this.resolveInteraction(state.key, text)
      return
    }

    if (role.role === 'none') {
      await this.rejectStranger(state, message)
      return
    }

    const command = parseCommand(text)
    if (command !== undefined && (COMMANDS as readonly string[]).includes(command.name)) {
      await this.handleCommand(state, message, command, role)
      return
    }
    if (command !== undefined) {
      await this.sendText(state, `未知命令 ${command.name}，发送 /help 查看可用命令。`)
      return
    }

    if (text === '' && message.images.length === 0) return
    this.enqueue(state, { ...message, text })
  }

  /**
   * 主动推送：不依赖入站回合，直接发到已记录的 peer。
   * 微信必须带上次入站消息的 context_token；QQ 无回复上下文时按主动消息发送。
   */
  async push(request: PushRequest): Promise<PushResult> {
    if (this.disposed) throw new Error('Link 插件已停止')
    const adapter = this.adapters.get(request.channel)
    if (adapter === undefined) throw new Error(`${request.channel} 渠道未启用`)
    const text = String(request.text ?? '').trim()
    if (text === '') throw new Error('推送内容不能为空')
    const target = this.resolvePushTarget(request.channel, request.peer)
    const peer = this.outboundPeerForRecord(target.key, target.record)
    if (request.channel === 'weixin' && peer.contextToken === undefined) {
      throw new Error('微信主动推送需要 context_token：请先让对方在微信里给机器人发一条消息')
    }
    await this.waitForPushRate(target.key)
    const chunks = splitText(text, adapter.capabilities.maxChars)
    for (let index = 0; index < chunks.length; index += 1) {
      if (index > 0) await new Promise(resolve => setTimeout(resolve, adapter.capabilities.sendIntervalMs))
      await adapter.sendText(peer, chunks[index])
    }
    return { channel: request.channel, peer: maskPeer(target.record), chunks: chunks.length }
  }

  /** 在已记录的 peer 中定位推送目标；query 支持 userId / peerId 或其唯一前缀。 */
  private resolvePushTarget(channel: ChannelName, query: string | undefined): { key: string; record: PeerRecord } {
    // 只推私聊、且必须是已授权对象（owner/白名单），避免把本机信息发给陌生人或群。
    const entries = this.store.peerEntries().filter(entry => {
      if (!entry.key.startsWith(`${channel}:`)) return false
      const kind = entry.record.peerKind ?? 'private'
      const userId = entry.record.userId ?? ''
      if (kind !== 'private' || userId === '') return false
      return this.security.roleFor(channel, { kind, id: entry.record.peerId ?? '' }, userId).role !== 'none'
    })
    if (entries.length === 0) {
      throw new Error(`没有可推送的已授权 ${channel} 对象：需要 owner/白名单对象先发一条消息（只支持私聊主动推送）`)
    }
    const wanted = String(query ?? '').trim().toLowerCase()
    let matched = entries
    if (wanted !== '') {
      matched = entries.filter(entry => matchesPeer(entry.record, wanted))
      if (matched.length === 0) {
        throw new Error(`没有匹配的 ${channel} 对象；可用的有：${entries.map(entry => maskPeer(entry.record)).join('、')}`)
      }
    }
    if (matched.length > 1) {
      throw new Error(`${channel} 有多个对象，请用 peer 指定：${matched.map(entry => maskPeer(entry.record)).join('、')}`)
    }
    return matched[0]
  }

  private outboundPeerForRecord(key: string, record: PeerRecord): OutboundPeer {
    const [channel, account = ''] = key.split(':')
    const kind = record.peerKind ?? 'private'
    const id = record.peerId ?? record.userId ?? ''
    return {
      channel: channel as ChannelName,
      account,
      kind,
      id,
      userId: record.userId ?? id,
      ...(record.contextToken !== undefined ? { contextToken: record.contextToken } : {}),
    }
  }

  private async waitForPushRate(key: string): Promise<void> {
    const now = Date.now()
    const times = (this.pushRate.get(key) ?? []).filter(time => now - time < 60_000)
    if (times.length >= this.config.perMinute) {
      const waitMs = 60_000 - (now - times[0]) + 50
      this.log(`主动推送触发限流，等待 ${Math.round(waitMs / 1000)} 秒`)
      await new Promise(resolve => setTimeout(resolve, waitMs))
      times.length = 0
    }
    times.push(Date.now())
    this.pushRate.set(key, times)
  }

  /** 陌生人处理：私聊可申请配对，群聊静默忽略。 */
  private async rejectStranger(state: PeerState, message: InboundMessage): Promise<void> {
    if (message.peer.kind !== 'private' || message.text === '') return
    const pairing = this.security.startPairing(message)
    if (pairing === undefined) return
    await this.sendText(
      state,
      `你还没有被授权使用这个机器人。\n配对码：${pairing.code}（10 分钟内有效）\n请让管理员在已授权的会话里发送 /approve ${pairing.code}。`,
    )
  }

  private enqueue(state: PeerState, message: InboundMessage): void {
    if (state.queue.length >= this.config.queueLimit) {
      void this.sendText(state, '前面的消息还在处理，请稍后再发。')
      return
    }
    state.queue.push(message)
    void this.drain(state)
  }

  private async drain(state: PeerState): Promise<void> {
    if (state.draining) return
    state.draining = true
    try {
      while (state.queue.length > 0) {
        const message = state.queue.shift()
        if (message === undefined) break
        await this.runTurn(state, message)
      }
    } finally {
      state.draining = false
    }
  }

  private async ensureSession(state: PeerState): Promise<string> {
    if (state.sessionId !== undefined && state.sessionId !== '') {
      const found = await this.ctx.sessionController.resolveAgent(state.sessionId)
      if (!('error' in found)) {
        this.sessionIndex.set(state.sessionId, state.key)
        return state.sessionId
      }
      this.log(`会话 ${shortId(state.sessionId)} 不可恢复（${found.error.code}），将新建`)
    }
    let target: SessionCreationTarget | undefined
    if (this.options.resolveSessionTarget !== undefined) {
      try {
        target = await this.options.resolveSessionTarget()
      } catch (error) {
        this.log(`解析会话工作目录失败：${(error as Error).message}`)
      }
    } else if (this.config.cwd !== '') {
      target = { cwd: this.config.cwd }
    }
    const created = await this.ctx.sessionController.create(target ?? {})
    state.sessionId = created.sessionId
    this.store.setPeer(state.key, { sessionId: created.sessionId, createdAt: Date.now() })
    this.sessionIndex.set(created.sessionId, state.key)
    this.log(`为 ${state.channel}/${shortId(state.userId)} 新建会话 ${shortId(created.sessionId)}`)
    return created.sessionId
  }

  private async runTurn(state: PeerState, message: InboundMessage): Promise<void> {
    const startedAt = Date.now()
    let sessionId: string
    try {
      sessionId = await this.ensureSession(state)
    } catch (error) {
      if (this.isStaleContext(error)) {
        this.log(`${state.channel} 实例已失效（插件已重载），停止该适配器以避免重复回复`)
        void this.adapters.get(state.channel)?.stop()
        return
      }
      await this.sendText(state, `无法创建会话：${(error as Error).message}`)
      return
    }

    const requestId = `link-${randomUUID()}`
    const content: Array<{ type: 'text'; text: string } | { type: 'image'; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string; name?: string }> = []
    if (message.text !== '') content.push({ type: 'text', text: message.text })
    for (const image of message.images) {
      content.push({ type: 'image', mediaType: image.mediaType, data: image.data, ...(image.name !== undefined ? { name: image.name } : {}) })
    }
    if (content.length === 0) return

    const result = new Promise<TurnOutcome>(resolve => {
      const pending: PendingTurn = {
        requestId,
        sessionId,
        admitted: false,
        turn: undefined,
        buffer: [],
        startedAt,
        resolve,
        timer: undefined,
      }
      pending.timer = setTimeout(() => {
        if (state.pending === pending) state.pending = undefined
        resolve({ timedOut: true })
      }, this.config.replyTimeoutMs)
      state.pending = pending
    })

    try {
      const adapter = this.adapters.get(state.channel)
      await adapter?.sendTyping?.(this.outboundPeer(state, message), true)
      await this.ctx.sessionController.prompt(
        { requestId, sessionId, mode: 'queue', content, clientTimeZone: 'Asia/Shanghai' },
        AbortSignal.timeout(30_000),
      )
    } catch (error) {
      if (state.pending?.requestId === requestId) {
        if (state.pending.timer !== undefined) clearTimeout(state.pending.timer)
        state.pending = undefined
      }
      if (this.isStaleContext(error)) {
        this.log(`${state.channel} 实例已失效（插件已重载），停止该适配器以避免重复回复`)
        void this.adapters.get(state.channel)?.stop()
        return
      }
      await this.sendText(state, `消息未被接受：${(error as Error).message}`)
      return
    }

    const outcome = await result
    await this.adapters.get(state.channel)?.sendTyping?.(this.outboundPeer(state, message), false)

    if (outcome.timedOut === true) {
      await this.sendText(state, `这一轮超过 ${formatDuration(this.config.replyTimeoutMs)} 仍未结束，已停止等待；可发送 /status 查看会话。`)
      return
    }

    const text = stripMarkdown(outcome.text ?? '')
    if (text === '') {
      await this.sendText(state, '（这一轮没有文本输出）')
      return
    }
    this.log(`回合完成：${state.channel}/${shortId(state.userId)}，${formatDuration(Date.now() - startedAt)}`)
    await this.sendChunks(state, text)
  }

  private onSessionEvent(session: SessionLike, event: SessionEventLike): void {
    if (this.disposed) return
    const key = this.sessionIndex.get(session.id)
    if (key === undefined) {
      this.onLocalSessionEvent(session, event)
      return
    }
    const state = this.states.get(key)
    const pending = state?.pending
    if (state === undefined || pending === undefined || pending.sessionId !== session.id) return

    switch (event.type) {
      case 'user/message': {
        if (event.data?.source?.rpcId === pending.requestId) pending.admitted = true
        break
      }
      case 'turn/start': {
        if (pending.admitted) pending.turn = Number(event.data?.turn)
        break
      }
      case 'assistant/message': {
        if (!pending.admitted) break
        if (pending.turn !== undefined && Number(event.data?.turn) !== pending.turn) break
        const blocks = (event.data?.message?.content ?? []) as Array<{ type?: string; text?: string }>
        const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('')
        if (text !== '') pending.buffer.push(text)
        break
      }
      case 'tool/call': {
        if (!pending.admitted || !this.config.progress) break
        const now = Date.now()
        if (now - state.lastProgressAt < 8000) break
        state.lastProgressAt = now
        void this.sendText(state, progressDetail(String(event.data?.name ?? ''), String(event.data?.arguments ?? '')))
        break
      }
      case 'turn/end': {
        if (!pending.admitted) break
        if (pending.turn !== undefined && Number(event.data?.turn) !== pending.turn) break
        if (state.pending !== pending) break
        state.pending = undefined
        if (pending.timer !== undefined) clearTimeout(pending.timer)
        pending.resolve({ text: pending.buffer.join('') })
        break
      }
      default:
        break
    }
  }

  /** 本机会话（非聊天来源）的自动进度/完成通知。 */
  private onLocalSessionEvent(session: SessionLike, event: SessionEventLike): void {
    const notify = this.config.notify
    if (!notify.enabled) return
    const header = session.header
    const isSubagent = header?.origin === 'subagent' || (header?.delegationDepth ?? 0) > 0
    if (isSubagent && !notify.subagents) return
    const type = String(event.type ?? '')
    if (type === 'session/title') {
      // 标题可能在任何 turn 之前/之间到达；先缓存，等建状态时再取。
      const title = typeof event.data?.title === 'string' ? event.data.title.trim() : ''
      if (title !== '') {
        this.sessionTitles.set(session.id, title)
        const existing = this.notifyStates.get(session.id)
        if (existing !== undefined) existing.title = title
      }
      return
    }
    let state = this.notifyStates.get(session.id)
    if (type === 'turn/start') {
      state = {
        turn: Number(event.data?.turn) || 0,
        startedAt: Date.now(),
        lastProgressAt: 0,
        lastText: '',
        title: state?.title ?? this.sessionTitles.get(session.id) ?? this.options.resolveSessionTitle?.(session),
        completionTurn: undefined,
        subagent: isSubagent,
        parentId: state?.parentId ?? header?.parentSession,
        label: state?.label,
        startNotified: state?.startNotified ?? false,
        steps: [],
        stepSeq: 0,
      }
      this.notifyStates.set(session.id, state)
      if (!isSubagent) this.parentSubagentTotals.set(session.id, 0)
      return
    }
    if (type === 'subagent/descriptor') {
      if (state === undefined) {
        state = {
          turn: 0,
          startedAt: Date.now(),
          lastProgressAt: 0,
          lastText: '',
          title: this.sessionTitles.get(session.id) ?? this.options.resolveSessionTitle?.(session),
          completionTurn: undefined,
          subagent: true,
          parentId: header?.parentSession,
          label: undefined,
          startNotified: false,
          steps: [],
          stepSeq: 0,
        }
        this.notifyStates.set(session.id, state)
      }
      const label = typeof event.data?.label === 'string' ? event.data.label.trim() : ''
      if (label !== '') state.label = label
      this.startSubagent(session, state)
      return
    }
    if (state === undefined) return
    if (state.title === undefined || state.title === '') {
      const resolved = this.options.resolveSessionTitle?.(session)
      if (resolved !== undefined) state.title = resolved
    }
    if (type === 'assistant/message') {
      const blocks = (event.data?.message?.content ?? []) as Array<{ type?: string; text?: string }>
      const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('')
      // assistant/message 可能是增量片段，必须累加；只保留最后一段会丢掉前半段回答。
      if (text !== '') state.lastText += text
      return
    }
    if (state.subagent) {
      if (type === 'turn/end') this.finishSubagent(session, state, event)
      return
    }
    if (type === 'tool/call') {
      const name = String(event.data?.name ?? '')
      if (name === '') return
      const callId = String(event.data?.callId ?? '')
      const argumentsJson = String(event.data?.arguments ?? '')
      state.stepSeq += 1
      state.steps.push({
        index: state.stepSeq,
        callId,
        name,
        action: progressDetail(name, argumentsJson),
        status: 'running',
        effect: undefined,
        startedAt: Date.now(),
      })
      if (!notify.progress) return
      const now = Date.now()
      if (now - state.lastProgressAt < notify.minIntervalMs) return
      state.lastProgressAt = now
      const active = this.activeSubagents.get(session.id)?.size ?? 0
      const lines = [this.notifyHeader(session, state), ...this.stepLines(state)]
      if (active > 0) lines.push(`· 子代理 ${active} 个运行中`)
      void this.notify(lines.join('\n'))
      this.clearCompletedSteps(state)
      return
    }
    if (type === 'tool/result') {
      const message = event.data?.message
      const callId = String(message?.toolCallId ?? message?.source?.callId ?? '')
      const step = callId === '' ? undefined : state.steps.find(candidate => candidate.callId === callId)
      if (step === undefined) return
      const blocks = (message?.content ?? []) as Array<{ type?: string; text?: string }>
      const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')
      const failed = message?.isError === true
      const reason = typeof event.data?.error?.reason === 'string' ? event.data.error.reason : ''
      const duration = Date.now() - step.startedAt
      const effect = effectSummary(step.name, text, failed, reason)
      step.status = failed ? 'failed' : 'done'
      step.effect = effect === '' ? '' : duration >= 1000 ? `${effect}（${formatDuration(duration)}）` : effect
      // 长命令或失败立即补一条结果；短命令攒到下一次进度/完成通知，逐步列出。
      if (notify.progress && (failed || duration >= notify.minIntervalMs)) {
        const now = Date.now()
        if (now - state.lastProgressAt >= notify.minIntervalMs) {
          state.lastProgressAt = now
          const lines = [this.notifyHeader(session, state), ...this.stepLines(state)]
          void this.notify(lines.join('\n'))
          this.clearCompletedSteps(state)
        }
      }
      return
    }
    if (type === 'turn/end' && notify.completion) {
      const turn = Number(event.data?.turn) || state.turn
      if (state.completionTurn === turn) return
      state.completionTurn = turn
      const elapsed = state.startedAt > 0 ? Date.now() - state.startedAt : 0
      const time = elapsed > 0 ? `（用时 ${formatDuration(elapsed)}）` : ''
      const total = this.parentSubagentTotals.get(session.id) ?? 0
      const extra = total > 0 ? `，含 ${total} 个子代理` : ''
      const detail = stripMarkdown(state.lastText).trim()
      const lines = [
        this.notifyHeader(session, state),
        `✅ 已完成${time}${extra}`,
        ...this.stepLines(state),
        ...(detail === '' ? [] : [detail]),
      ]
      void this.notify(lines.join('\n'))
      this.notifyStates.delete(session.id)
      this.parentSubagentTotals.delete(session.id)
    }
  }

  private notifyHeader(session: SessionLike, state: SessionNotifyState): string {
    const cwd = session.header?.cwd
    const fallback = cwd === undefined || cwd === '' ? '未知工区' : String(cwd).split(/[\\/]/).filter(Boolean).pop() ?? cwd
    const workspace = this.options.workspaceLabel?.(cwd) ?? fallback
    return `🗂 工区：${workspace === '' ? '未知工区' : workspace}\n💬 会话：${this.sessionDisplay(session, state)}`
  }

  /** 列出本轮尚未发送的每一步：运行中、成功（带效果）、失败。 */
  private stepLines(state: SessionNotifyState): string[] {
    return state.steps.map(step => {
      if (step.status === 'running') return `#${step.index} ▶ ${step.action}`
      const action = step.action.replace(/^正在/, '')
      const effect = step.effect === undefined || step.effect === '' ? '' : ` → ${step.effect}`
      const mark = step.status === 'failed' ? '✗' : '✓'
      return `#${step.index} ${mark} ${action}${effect}`
    })
  }

  /** 已发送的完成步骤移除，运行中的保留到下一次通知。 */
  private clearCompletedSteps(state: SessionNotifyState): void {
    state.steps = state.steps.filter(step => step.status === 'running')
  }

  private startSubagent(session: SessionLike, state: SessionNotifyState): void {
    if (state.startNotified) return
    state.startNotified = true
    if (state.parentId === undefined) return
    const active = this.activeSubagents.get(state.parentId) ?? new Set<string>()
    const first = active.size === 0
    active.add(session.id)
    this.activeSubagents.set(state.parentId, active)
    this.parentSubagentTotals.set(state.parentId, (this.parentSubagentTotals.get(state.parentId) ?? 0) + 1)
    // 同一批子代理只报一次开始，避免一次 fan-out 把微信低频额度打满。
    if (first) void this.notify(`🤖 子代理开始：${this.notifyLabel(session, state)}（${this.sessionTag(session)}）· 父 ${this.parentDisplay(state.parentId)}`)
  }

  private finishSubagent(session: SessionLike, state: SessionNotifyState, event: SessionEventLike): void {
    const turn = Number(event.data?.turn) || state.turn
    if (state.completionTurn === turn) return
    state.completionTurn = turn
    let batchDone = false
    if (state.parentId !== undefined) {
      const active = this.activeSubagents.get(state.parentId)
      active?.delete(session.id)
      batchDone = active === undefined || active.size === 0
      if (batchDone) this.activeSubagents.delete(state.parentId)
    }
    // 批次里最后一个结束才报完成，中间的子代理不单独发消息。
    if (batchDone && state.parentId !== undefined) {
      const total = this.parentSubagentTotals.get(state.parentId) ?? 0
      void this.notify(`✅ 子代理全部完成（累计 ${total} 个）· ${this.parentDisplay(state.parentId)}`)
    }
    this.notifyStates.delete(session.id)
  }

  private notifyLabel(session: SessionLike, state: SessionNotifyState): string {
    const label = state.label ?? state.title ?? ''
    if (label !== '') return label.length > 24 ? `${label.slice(0, 24)}…` : label
    return '未命名子代理'
  }

  private sessionTag(session: SessionLike): string {
    return shortId(session.id, 8)
  }

  /** 推送标题：会话名（会话 id），名优先用标题，没有标题时用「未命名会话」。 */
  private sessionDisplay(session: SessionLike, state: SessionNotifyState): string {
    const title = state.title ?? state.label ?? ''
    const name = title === '' ? '未命名会话' : title.length > 24 ? `${title.slice(0, 24)}…` : title
    return `${name}（${this.sessionTag(session)}）`
  }

  /** 父会话展示：聊天来源用对方用户名，否则用标题；都带短 id。 */
  private parentDisplay(sessionId: string | undefined): string {
    if (sessionId === undefined) return '未知'
    const key = this.sessionIndex.get(sessionId)
    const chat = key === undefined ? undefined : this.states.get(key)
    if (chat?.userName !== undefined && chat.userName !== '') return `${chat.userName}（${shortId(sessionId, 8)}）`
    const state = this.notifyStates.get(sessionId)
    const title = state?.title ?? ''
    const name = title === '' ? '未命名会话' : title.length > 24 ? `${title.slice(0, 24)}…` : title
    return `${name}（${shortId(sessionId, 8)}）`
  }

  /** 自动通知的发送计数，供 /status 展示。 */
  notifyStats(): { sent: number; lastAt: number; lastError?: string; activeSubagents: number } {
    let activeSubagents = 0
    for (const active of this.activeSubagents.values()) activeSubagents += active.size
    return {
      sent: this.notifySent,
      lastAt: this.notifyLastAt,
      ...(this.notifyLastError === undefined ? {} : { lastError: this.notifyLastError }),
      activeSubagents,
    }
  }

  /** 自动通知失败只记一次，避免没有 peer / token 时刷日志。 */
  private async notify(text: string): Promise<void> {
    const notify = this.config.notify
    if (!notify.enabled) return
    const failures: string[] = []
    let delivered = 0
    for (const channel of notify.channels) {
      try {
        await this.push({
          channel,
          ...(notify.peer === '' ? {} : { peer: notify.peer }),
          text,
        })
        delivered += 1
      } catch (error) {
        failures.push(`${channel}: ${(error as Error).message}`)
      }
    }
    if (delivered > 0) {
      this.notifySent += delivered
      this.notifyLastAt = Date.now()
    }
    if (failures.length > 0) {
      this.notifyLastError = failures.join('；')
      if (this.notifyErrorLogged) return
      this.notifyErrorLogged = true
      this.log(`自动通知发送失败：${this.notifyLastError}`)
      return
    }
    this.notifyLastError = undefined
    this.notifyErrorLogged = false
  }

  private async onApproval(request: ApprovalRequestLike, next: () => Promise<ApprovalOutcome>): Promise<ApprovalOutcome> {
    if (this.disposed) return next()
    const key = this.sessionIndex.get(agentSessionId(request.agent) ?? '')
    if (key === undefined) return next()
    const state = this.states.get(key)
    if (state === undefined) return next()

    const reason = request.displayReason?.zh ?? request.displayReason?.en ?? request.reason ?? ''
    const text = [
      `需要你的批准：${request.toolName}`,
      reason === '' ? '' : reason,
      `回复「允许」或「拒绝」；${formatDuration(this.config.approvalTimeoutMs)} 内未回复视为拒绝。`,
    ].filter(Boolean).join('\n')

    const answer = await this.askInteraction<{ kind: 'allowed-once' | 'rejected' }>(key, state, {
      kind: 'approval',
      text,
      timeoutMs: this.config.approvalTimeoutMs,
      fallback: { kind: 'rejected' },
      parse: value => ({ kind: isAllow(value) ? 'allowed-once' : 'rejected' }),
    })
    return answer === undefined ? 'rejected' : answer.kind
  }

  private async onQuestion(request: AskUserQuestionRequestLike, next: () => Promise<AskUserQuestionAnswer>): Promise<AskUserQuestionAnswer> {
    if (this.disposed) return next()
    const key = this.sessionIndex.get(agentSessionId(request.agent) ?? '')
    if (key === undefined) return next()
    const state = this.states.get(key)
    if (state === undefined) return next()

    const questions = request.questions ?? []
    if (questions.length === 0) return next()

    const answer = await this.askInteraction<AskUserQuestionAnswer>(key, state, {
      kind: 'question',
      text: this.formatQuestions(questions),
      timeoutMs: this.config.questionTimeoutMs,
      fallback: undefined,
      parse: value => ({ answers: this.parseAnswers(questions, value) }),
    })
    return answer === undefined ? next() : answer
  }

  private formatQuestions(questions: AskUserQuestionItem[]): string {
    const lines = ['需要你回答：']
    questions.forEach((question, index) => {
      const prefix = questions.length > 1 ? `${index + 1}. ` : ''
      lines.push(`${prefix}${question.question}`)
      if (question.detail !== undefined) lines.push(`   ${question.detail}`)
      ;(question.options ?? []).forEach((option, optionIndex) => {
        lines.push(`   ${optionIndex + 1}) ${option.label}${option.description !== undefined ? ` — ${option.description}` : ''}`)
      })
    })
    lines.push('直接回复序号；带选项时可回复多个序号（用逗号分隔），没有选项时回复文字。')
    return lines.join('\n')
  }

  private parseAnswers(questions: AskUserQuestionItem[], answer: string): Array<{ id: string; selected: string[]; custom?: string }> {
    const raw = String(answer ?? '').trim()
    if (questions.length === 1) {
      const question = questions[0]
      const options = question.options ?? []
      const indices = raw.split(/[,\s，、]+/).map(Number).filter(value => Number.isInteger(value) && value >= 1 && value <= options.length)
      if (options.length > 0 && indices.length > 0) {
        return [{ id: question.id, selected: [...new Set(indices.map(value => options[value - 1].label))] }]
      }
      return [{ id: question.id, selected: [], custom: raw }]
    }

    const lineMap = new Map<number, string>()
    for (const line of raw.split(/\r?\n/)) {
      const match = /^\s*(\d+)[.、:：)]\s*([\s\S]*)$/.exec(line)
      if (match !== null) lineMap.set(Number(match[1]) - 1, match[2].trim())
    }
    return questions.map((question, index) => {
      const value = lineMap.get(index)
      if (value === undefined) return { id: question.id, selected: [], custom: '' }
      const options = question.options ?? []
      const optionIndex = Number(value)
      if (options.length > 0 && Number.isInteger(optionIndex) && optionIndex >= 1 && optionIndex <= options.length) {
        return { id: question.id, selected: [options[optionIndex - 1].label] }
      }
      return { id: question.id, selected: [], custom: value }
    })
  }

  private askInteraction<T>(
    key: string,
    state: PeerState,
    options: { kind: 'approval' | 'question'; text: string; timeoutMs: number; fallback: T | undefined; parse: (answer: string) => T },
  ): Promise<T | undefined> {
    return new Promise<T | undefined>(resolve => {
      const previous = this.interactions.get(key)
      if (previous !== undefined) {
        clearTimeout(previous.timer)
        previous.resolve(options.fallback)
      }
      const timer = setTimeout(() => {
        this.interactions.delete(key)
        resolve(options.fallback)
      }, options.timeoutMs)
      this.interactions.set(key, {
        kind: options.kind,
        timer,
        resolve: value => {
          this.interactions.delete(key)
          resolve(value as T | undefined)
        },
        parse: options.parse as (answer: string) => unknown,
      })
      void this.sendText(state, options.text)
    })
  }

  private resolveInteraction(key: string, text: string): void {
    const interaction = this.interactions.get(key)
    if (interaction === undefined) return
    clearTimeout(interaction.timer)
    this.interactions.delete(key)
    interaction.resolve(interaction.parse(text))
  }

  private async handleCommand(state: PeerState, message: InboundMessage, command: ParsedCommand, role: { role: string }): Promise<void> {
    switch (command.name) {
      case '/help':
        await this.sendText(state, [
          '可用命令：',
          '/new 新建一个会话',
          '/stop 停止当前这一轮',
          '/status 查看连接与会话状态',
          '/approve <配对码> 批准一个陌生人（仅管理员）',
        ].join('\n'))
        return
      case '/new': {
        if (role.role !== 'owner') {
          await this.sendText(state, '只有管理员可以新建会话。')
          return
        }
        state.sessionId = undefined
        this.store.removePeer(state.key)
        await this.ensureSession(state)
        await this.sendText(state, `已新建会话：${shortId(state.sessionId ?? '')}（空白会话要等第一条消息后才在侧边栏显示）。`)
        return
      }
      case '/stop': {
        if (state.sessionId === undefined) {
          await this.sendText(state, '当前没有进行中的会话。')
          return
        }
        this.ctx.sessionController.cancel({ sessionId: state.sessionId })
        await this.sendText(state, '已请求停止当前这一轮。')
        return
      }
      case '/status': {
        const adapter = this.adapters.get(state.channel)
        const status = adapter?.status() ?? { connected: false }
        await this.sendText(state, [
          `渠道：${state.channel}（${status.connected === true ? '已连接' : '未连接'}${status.detail !== undefined ? `，${status.detail}` : ''}）`,
          `会话：${state.sessionId !== undefined ? shortId(state.sessionId) : '未创建'}`,
          `权限：${this.security.describe(message)}`,
          `队列：${state.queue.length} 条排队`,
          `运行时长：${formatDuration(Date.now() - this.startedAt)}`,
        ].join('\n'))
        return
      }
      case '/approve': {
        if (role.role !== 'owner') {
          await this.sendText(state, '只有管理员可以批准配对。')
          return
        }
        const result = this.security.approve(command.args)
        await this.sendText(state, result.ok
          ? `已批准：${result.record.channel}/${result.record.userId}`
          : `配对码不可用（${result.reason}）。`)
        return
      }
      default:
        return
    }
  }

  private outboundPeer(state: PeerState, message?: InboundMessage): OutboundPeer {
    return {
      channel: state.channel,
      account: state.account,
      kind: state.peer.kind,
      id: state.peer.id,
      userId: state.userId,
      ...(state.contextToken !== undefined || message?.contextToken !== undefined
        ? { contextToken: state.contextToken ?? message?.contextToken }
        : {}),
      ...(state.replyTo !== undefined || message?.replyTo !== undefined
        ? { replyTo: state.replyTo ?? message?.replyTo }
        : {}),
    }
  }

  /** Cordis 在插件卸载后拒绝服务访问；这不是用户可见的业务错误。 */
  private isStaleContext(error: unknown): boolean {
    const message = String((error as Error | undefined)?.message ?? '')
    return message.includes('inactive context') || message.includes('cannot get required service')
  }

  private async sendText(state: PeerState, text: string): Promise<void> {
    if (this.disposed) return
    const adapter = this.adapters.get(state.channel)
    if (adapter === undefined) return
    await this.waitForRate(state)
    try {
      await adapter.sendText(this.outboundPeer(state), text)
    } catch (error) {
      this.log(`${state.channel} 发送失败：${(error as Error).message}`)
    }
  }

  private async sendChunks(state: PeerState, text: string): Promise<void> {
    const adapter = this.adapters.get(state.channel)
    const capabilities: AdapterCapabilities | undefined = adapter?.capabilities
    const maxChars = capabilities?.maxChars ?? this.config.maxChars
    const gap = capabilities?.sendIntervalMs ?? this.config.weixin.sendIntervalMs
    const chunks = splitText(text, maxChars)
    for (let index = 0; index < chunks.length; index += 1) {
      if (index > 0) await new Promise(resolve => setTimeout(resolve, gap))
      await this.sendText(state, chunks[index])
    }
  }

  private async waitForRate(state: PeerState): Promise<void> {
    const now = Date.now()
    state.rate = state.rate.filter(time => now - time < 60_000)
    if (state.rate.length < this.config.perMinute) {
      state.rate.push(now)
      return
    }
    const oldest = state.rate[0] ?? now
    const waitMs = 60_000 - (now - oldest) + 50
    this.log(`${state.channel} 触发限流，等待 ${Math.round(waitMs / 1000)} 秒`)
    await new Promise(resolve => setTimeout(resolve, waitMs))
    state.rate.push(Date.now())
  }
}

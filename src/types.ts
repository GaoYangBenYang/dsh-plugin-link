/**
 * 渠道无关的消息类型、DSH 侧的结构化契约与插件配置类型。
 *
 * 这里不 import 任何 DSH 包：插件以结构化类型对接 Host，保持零运行时依赖，
 * 也避免绑定 DSH 内部包版本。
 */

export type ChannelName = 'weixin' | 'qq'

export type MediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export type PeerKind = 'private' | 'group'

export type Role = 'owner' | 'member' | 'none'

export interface PeerRef {
  kind: PeerKind
  id: string
}

export interface InboundImage {
  mediaType: MediaType
  /** base64 数据，不含 data URL 前缀。 */
  data: string
  name?: string
}

/** 适配器归一化后的入站消息。 */
export interface InboundMessage {
  channel: ChannelName
  account: string
  messageId: string
  peer: PeerRef
  userId: string
  userName: string
  text: string
  images: InboundImage[]
  mentionSelf: boolean
  /** iLink 的回复上下文；其它渠道可忽略。 */
  contextToken?: string
  /** 平台消息 id，用于引用回复。 */
  replyTo?: string
}

/** Bridge 交给适配器的出站寻址信息。 */
export interface OutboundPeer {
  channel: ChannelName
  account: string
  kind: PeerKind
  id: string
  userId: string
  contextToken?: string
  replyTo?: string
}

export interface AdapterCapabilities {
  maxChars: number
  sendIntervalMs: number
  groups: boolean
  images: boolean
}

export interface AdapterStatus {
  connected: boolean
  detail?: string
  lastEventAt?: number
  /** 最近一次成功轮询的时间；用来区分「长轮询还活着」与「只是没人发消息」。 */
  lastPollAt?: number
  /** 成功轮询次数，便于判断轮询循环是否仍在推进。 */
  pollCount?: number
  /** 最近一次错误文本；成功轮询后清空。 */
  lastError?: string
}

export interface ChannelAdapter {
  readonly channel: ChannelName
  readonly capabilities: AdapterCapabilities
  onMessage(handler: (message: InboundMessage) => void | Promise<void>): void
  start(): Promise<void>
  stop(): Promise<void>
  sendText(peer: OutboundPeer, text: string): Promise<void>
  sendTyping?(peer: OutboundPeer, active: boolean): Promise<void>
  status(): AdapterStatus
}

export interface DshLogger {
  info?(message: string): void
}

export type LoggerLike = DshLogger | ((message: string) => void)

export interface AgentLike {
  /** 当前 DSH 的 Agent 用 `id` 直接表示 SessionId。 */
  readonly id?: string
  /** 旧版结构（agent.session.id）；保留兼容。 */
  readonly session?: { readonly id?: string }
}

export interface SessionControllerLike {
  create(request: { cwd?: string; workspaceId?: string }): Promise<{ sessionId: string }>
  resolveAgent(sessionId: string): Promise<{ agent: AgentLike } | { error: { code: string; message?: string } }>
  prompt(request: PromptRequest, signal: AbortSignal): Promise<{ accepted: true }>
  cancel(request: { sessionId: string }): unknown
}

export interface PromptContentText {
  type: 'text'
  text: string
}

export interface PromptContentImage {
  type: 'image'
  mediaType: MediaType
  data: string
  name?: string
}

export type PromptContent = PromptContentText | PromptContentImage

export interface PromptRequest {
  requestId: string
  sessionId: string
  mode: 'queue' | 'steer'
  content: PromptContent[]
  clientTimeZone?: string
}

/** session/event 的最小结构；data 按事件类型分支读取。 */
export interface SessionEventLike {
  type: string
  data?: Record<string, any>
}

export interface SessionHeaderLike {
  readonly cwd?: string
  readonly origin?: 'subagent'
  readonly parentSession?: string
  readonly delegationDepth?: number
}

export interface SessionLike {
  id: string
  header?: SessionHeaderLike
}

export interface ApprovalRequestLike {
  agent?: AgentLike
  toolName: string
  reason?: string
  displayReason?: { en?: string; [locale: string]: string | undefined }
}

export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

export interface AskUserQuestionOption {
  label: string
  description?: string
}

export interface AskUserQuestionItem {
  id: string
  question: string
  detail?: string
  header?: string
  options?: AskUserQuestionOption[]
  multiSelect?: boolean
}

export interface AskUserQuestionAnswerItem {
  id: string
  selected: string[]
  custom?: string
}

export interface AskUserQuestionAnswer {
  answers: AskUserQuestionAnswerItem[]
}

export interface AskUserQuestionRequestLike {
  questions: AskUserQuestionItem[]
  agent?: AgentLike
}

/** 新建会话的目标：`workspaceId` 让 DSH 自动把会话挂到工作区，与 `cwd` 二选一。 */
export interface SessionCreationTarget {
  readonly workspaceId?: string
  readonly cwd?: string
}

/** 插件运行所需的 Host 能力；缺失字段由 adapter/测试桩补齐。 */
export interface DshContext {
  logger?: DshLogger | ((name: string) => DshLogger)
  on(event: string, listener: (...args: any[]) => any, options?: { prepend?: boolean; global?: boolean }): () => void
  effect?(callback: () => () => void | Promise<void>): unknown
  get?(name: string): unknown
  inject?(names: string[], callback: (scope: Record<string, any>) => void): unknown
  sessionController: SessionControllerLike
}

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

export interface WeixinConfig {
  enabled: boolean
  baseUrl: string
  token: string
  botAgent: string
  appVersion: string
  pollTimeoutSec: number
  sendIntervalMs: number
  qrTimeoutMs: number
}

export interface QqOfficialConfig {
  enabled: boolean
  /** 开放平台机器人 AppID。 */
  appId: string
  /** 开放平台机器人 AppSecret；与 token 二选一。 */
  clientSecret: string
  /** 直接提供 access token 时跳过换取流程。 */
  token: string
  /** 使用沙箱环境（sandbox.api.sgroup.qq.com）。 */
  sandbox: boolean
  /** 事件订阅位；默认群与私聊事件。 */
  intents: number
  /** 单条消息上限。 */
  maxChars: number
  sendIntervalMs: number
  /** 同一被动回复 msg_id 下允许的回复条数。 */
  passiveReplyLimit: number
}

export interface SecurityConfig {
  owners: Record<ChannelName, string[]>
  bootstrapOwner: boolean
  privateMode: 'allowlist' | 'open' | 'disabled'
  privateAllow: Record<ChannelName, string[]>
  groupMode: 'allowlist' | 'open'
  groupAllow: Record<ChannelName, string[]>
  pairing: boolean
}

/** 自动进度/完成通知：把本机各个 DSH 会话的动静推到聊天。 */
export interface NotifyConfig {
  enabled: boolean
  /** 要推送的渠道；同一个事件会向每个渠道各发一条。 */
  channels: ChannelName[]
  /** 目标 peer；空表示每个渠道只有一个已授权私聊对象时自动使用。 */
  peer: string
  progress: boolean
  completion: boolean
  /** 是否推送子代理的开始/批次完成。 */
  subagents: boolean
  /** 同一会话两次进度通知的最小间隔。 */
  minIntervalMs: number
}

export interface LinkConfig {
  cwd: string
  /** 自动创建并复用 <DSH_HOME>/link 的 Link 工作区，把新建会话归入该分组。 */
  autoWorkspace: boolean
  stateDir: string
  maxChars: number
  perMinute: number
  queueLimit: number
  replyTimeoutMs: number
  approvalTimeoutMs: number
  questionTimeoutMs: number
  progress: boolean
  weixin: WeixinConfig
  qq: QqOfficialConfig
  security: SecurityConfig
  notify: NotifyConfig
}

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------

export interface PeerRecord {
  sessionId: string
  createdAt?: number
  lastAt?: number
  /** 渠道内的 peer 身份，用于主动推送时定位对象。 */
  peerKind?: PeerKind
  peerId?: string
  userId?: string
  userName?: string
  /** 微信 iLink 的会话上下文令牌；主动推送必须带上。 */
  contextToken?: string
  contextTokenAt?: number
}

/** 主动推送请求；不经过入站消息，直接发到已记录的 peer。 */
export interface PushRequest {
  channel: ChannelName
  /** 目标 peer 的 userId / peerId（或前缀）；省略时要求该渠道只有一个候选。 */
  peer?: string
  text: string
}

export interface PushResult {
  channel: ChannelName
  /** 脱敏后的目标标识，便于日志与回执。 */
  peer: string
  chunks: number
}

export interface BotRecord {
  token?: string
  baseUrl?: string
  expiresAt?: number
  ilinkBotId?: string
  ilinkUserId?: string
  appId?: string
  /** 面板里保存的 QQ AppSecret；只落在本地状态文件，不出现在状态响应里。 */
  clientSecret?: string
  /** 面板保存配置后置为 true，重启后继续启用该渠道。 */
  enabled?: boolean
  sandbox?: boolean
  confirmedAt?: string
  /** iLink 长轮询游标；按协议建议持久化，重启后接着上次位置继续收消息。 */
  getUpdatesBuf?: string
}

export interface PairingRecord {
  channel: ChannelName
  userId: string
  peerId: string
  kind: PeerKind
  name: string
  expiresAt: number
}

export interface SecurityState {
  owners: Partial<Record<ChannelName, string[]>>
  privateAllow: Partial<Record<ChannelName, string[]>>
  groupAllow: Partial<Record<ChannelName, string[]>>
  pairings: Record<string, PairingRecord>
}

export interface NotifySettings {
  enabled?: boolean
  channels?: ChannelName[]
  progress?: boolean
  completion?: boolean
  subagents?: boolean
  minIntervalMs?: number
}

export interface StoreState {
  version: number
  peers: Record<string, PeerRecord>
  bots: Record<string, BotRecord>
  security: SecurityState
  /** 面板保存的通知设置；只覆盖显式保存过的字段。 */
  notify?: NotifySettings
}

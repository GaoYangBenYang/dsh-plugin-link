/**
 * 插件配置的缺省值与归一化。
 *
 * DSH bundle patch 会整块替换 config，因此这里负责把缺省值与用户覆盖合并成
 * 一份可预测的配置；不依赖 schemastery，保持零运行时依赖。
 */

import type { ChannelName, LinkConfig, NotifyConfig, QqOfficialConfig, SecurityConfig, WeixinConfig } from './types.js'

const CHANNELS: ChannelName[] = ['weixin', 'qq']

const DEFAULT_CONFIG: LinkConfig = {
  /** Agent 会话的工作目录；空串表示跟随 DSH 默认。 */
  cwd: '',
  /** 默认开启：自动建 <DSH_HOME>/link 工作区，让插件新建的会话归入 Link 分组。 */
  autoWorkspace: true,
  /** 状态目录；空串表示 <DSH_HOME>/dsh-plugin-link。 */
  stateDir: '',
  maxChars: 1800,
  perMinute: 8,
  queueLimit: 5,
  replyTimeoutMs: 600_000,
  approvalTimeoutMs: 120_000,
  questionTimeoutMs: 300_000,
  progress: true,
  notify: {
    enabled: false,
    channels: ['weixin'],
    // 空 peer 表示该渠道只有一个已授权私聊对象时自动使用。
    peer: '',
    progress: true,
    completion: true,
    subagents: true,
    minIntervalMs: 60_000,
  },
  weixin: {
    enabled: true,
    baseUrl: 'https://ilinkai.weixin.qq.com',
    token: '',
    botAgent: 'dsh-plugin-link',
    appVersion: '2.4.6',
    pollTimeoutSec: 35,
    sendIntervalMs: 1200,
    qrTimeoutMs: 240_000,
  },
  qq: {
    enabled: false,
    appId: '',
    clientSecret: '',
    token: '',
    sandbox: false,
    // GROUP_AND_C2C_EVENT：QQ 群与私聊消息。
    intents: 1 << 25,
    maxChars: 1500,
    sendIntervalMs: 800,
    // 私聊官方上限是 4 条，取 4 对私聊与群聊都安全。
    passiveReplyLimit: 4,
  },
  security: {
    owners: { weixin: [], qq: [] },
    bootstrapOwner: true,
    privateMode: 'allowlist',
    privateAllow: { weixin: [], qq: [] },
    groupMode: 'allowlist',
    groupAllow: { weixin: [], qq: [] },
    pairing: true,
  },
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 只覆盖缺省结构里存在的键，拼写错误不会悄悄生效。 */
function mergeDefaults(target: Record<string, unknown>, source: unknown): void {
  if (!isRecord(source)) return
  for (const key of Object.keys(target)) {
    const value = source[key]
    if (value === undefined) continue
    const current = target[key]
    if (isRecord(current) && isRecord(value)) mergeDefaults(current, value)
    else if (!isRecord(current)) target[key] = value
  }
}

function positiveInt(value: unknown, fallback: number, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function stringList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  return [...new Set(list.map(item => String(item).trim()).filter(Boolean))]
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function mergeChannelMaps(section: Record<string, unknown>): Pick<SecurityConfig, 'owners' | 'privateAllow' | 'groupAllow'> {
  const owners = isRecord(section.owners) ? section.owners : {}
  const privateAllow = isRecord(section.privateAllow) ? section.privateAllow : {}
  const groupAllow = isRecord(section.groupAllow) ? section.groupAllow : {}
  return {
    owners: Object.fromEntries(CHANNELS.map(channel => [channel, stringList(owners[channel])])) as Record<ChannelName, string[]>,
    privateAllow: Object.fromEntries(CHANNELS.map(channel => [channel, stringList(privateAllow[channel])])) as Record<ChannelName, string[]>,
    groupAllow: Object.fromEntries(CHANNELS.map(channel => [channel, stringList(groupAllow[channel])])) as Record<ChannelName, string[]>,
  }
}

/**
 * 把用户配置归一成完整配置。
 * @param raw bundle patch 里的 config。
 */
export function normalizeConfig(raw: unknown): LinkConfig {
  const config = clone(DEFAULT_CONFIG)
  mergeDefaults(config as unknown as Record<string, unknown>, raw)

  config.cwd = String(config.cwd ?? '').trim()
  config.autoWorkspace = config.autoWorkspace !== false
  config.stateDir = String(config.stateDir ?? '').trim()
  config.maxChars = positiveInt(config.maxChars, DEFAULT_CONFIG.maxChars, { min: 200, max: 8000 })
  config.perMinute = positiveInt(config.perMinute, DEFAULT_CONFIG.perMinute, { min: 1, max: 120 })
  config.queueLimit = positiveInt(config.queueLimit, DEFAULT_CONFIG.queueLimit, { min: 1, max: 50 })
  config.replyTimeoutMs = positiveInt(config.replyTimeoutMs, DEFAULT_CONFIG.replyTimeoutMs, { min: 10_000 })
  config.approvalTimeoutMs = positiveInt(config.approvalTimeoutMs, DEFAULT_CONFIG.approvalTimeoutMs, { min: 5_000 })
  config.questionTimeoutMs = positiveInt(config.questionTimeoutMs, DEFAULT_CONFIG.questionTimeoutMs, { min: 5_000 })
  config.progress = config.progress !== false

  config.weixin = normalizeWeixin(config.weixin)
  config.qq = normalizeQq(config.qq)
  config.security = normalizeSecurity(config.security as unknown as Record<string, unknown>)
  config.notify = normalizeNotify(config.notify as unknown as Record<string, unknown>)

  // 环境变量只在配置留空时生效，便于不把密钥写进配置文件。
  if (config.weixin.token === '') config.weixin.token = String(process.env.DSH_LINK_WEIXIN_TOKEN ?? process.env.DSH_CLAW_WEIXIN_TOKEN ?? '').trim()
  if (config.qq.clientSecret === '') config.qq.clientSecret = String(process.env.DSH_LINK_QQ_CLIENT_SECRET ?? process.env.DSH_CLAW_QQ_CLIENT_SECRET ?? '').trim()
  if (config.qq.token === '') config.qq.token = String(process.env.DSH_LINK_QQ_TOKEN ?? process.env.DSH_CLAW_QQ_TOKEN ?? '').trim()

  return config
}

function normalizeWeixin(input: WeixinConfig): WeixinConfig {
  return {
    enabled: input.enabled !== false,
    baseUrl: String(input.baseUrl || DEFAULT_CONFIG.weixin.baseUrl).replace(/\/+$/, ''),
    token: String(input.token ?? '').trim(),
    botAgent: String(input.botAgent || DEFAULT_CONFIG.weixin.botAgent),
    appVersion: String(input.appVersion || DEFAULT_CONFIG.weixin.appVersion),
    pollTimeoutSec: positiveInt(input.pollTimeoutSec, DEFAULT_CONFIG.weixin.pollTimeoutSec, { min: 5, max: 60 }),
    sendIntervalMs: positiveInt(input.sendIntervalMs, DEFAULT_CONFIG.weixin.sendIntervalMs, { min: 100, max: 60_000 }),
    qrTimeoutMs: positiveInt(input.qrTimeoutMs, DEFAULT_CONFIG.weixin.qrTimeoutMs, { min: 30_000 }),
  }
}

function normalizeQq(input: QqOfficialConfig): QqOfficialConfig {
  return {
    enabled: input.enabled === true,
    appId: String(input.appId ?? '').trim(),
    clientSecret: String(input.clientSecret ?? '').trim(),
    token: String(input.token ?? '').trim(),
    sandbox: input.sandbox === true,
    intents: positiveInt(input.intents, DEFAULT_CONFIG.qq.intents, { min: 0, max: 2 ** 31 - 1 }),
    maxChars: positiveInt(input.maxChars, DEFAULT_CONFIG.qq.maxChars, { min: 200, max: 4000 }),
    sendIntervalMs: positiveInt(input.sendIntervalMs, DEFAULT_CONFIG.qq.sendIntervalMs, { min: 100, max: 60_000 }),
    passiveReplyLimit: positiveInt(input.passiveReplyLimit, DEFAULT_CONFIG.qq.passiveReplyLimit, { min: 1, max: 20 }),
  }
}

function normalizeSecurity(section: Record<string, unknown>): SecurityConfig {
  const maps = mergeChannelMaps(section)
  return {
    ...maps,
    bootstrapOwner: section.bootstrapOwner !== false,
    privateMode: oneOf(section.privateMode, ['allowlist', 'open', 'disabled'] as const, 'allowlist'),
    groupMode: oneOf(section.groupMode, ['allowlist', 'open'] as const, 'allowlist'),
    pairing: section.pairing !== false,
  }
}

function normalizeNotify(section: Record<string, unknown>): NotifyConfig {
  return {
    enabled: section.enabled === true,
    channels: normalizeChannels(section.channels ?? section.channel),
    peer: String(section.peer ?? '').trim(),
    progress: section.progress !== false,
    completion: section.completion !== false,
    subagents: section.subagents !== false,
    minIntervalMs: positiveInt(section.minIntervalMs, DEFAULT_CONFIG.notify.minIntervalMs, { min: 5000, max: 600_000 }),
  }
}

/** 允许 `channels: [...]`，也兼容旧的单值 `channel`。 */
function normalizeChannels(value: unknown): ChannelName[] {
  const raw = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  const picked = raw.filter((item): item is ChannelName => item === 'weixin' || item === 'qq')
  return picked.length === 0 ? [...DEFAULT_CONFIG.notify.channels] : [...new Set(picked)]
}

export { DEFAULT_CONFIG }

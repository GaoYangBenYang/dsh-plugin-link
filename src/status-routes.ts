/**
 * 状态面板的数据通道：只读状态、微信二维码，以及两个受控写操作。
 *
 * 路由是 exact 且位于 RPC 前缀之外，因此处理器自己做回环校验：
 * 读接口只接受 GET；写接口只接受回环来源的 JSON POST，并校验 Origin。
 */

import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ChannelAdapter, ChannelName, LinkConfig, DshContext, NotifySettings } from './types.js'
import type { Security } from './security.js'
import type { Store } from './store.js'
import { shortId } from './render.js'

export const STATUS_PATH = '/api/dsh-plugin-link/status'
export const QR_PATH = '/api/dsh-plugin-link/wechat-qr.svg'
export const WEIXIN_RESET_PATH = '/api/dsh-plugin-link/weixin/reset'
export const QQ_CONFIG_PATH = '/api/dsh-plugin-link/qq/config'
export const NOTIFY_CONFIG_PATH = '/api/dsh-plugin-link/notify/config'

const MAX_BODY_BYTES = 16 * 1024

interface WebServerLike {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
  getOrigin?(): string
}

export interface StatusReport {
  ok: true
  version: string
  uptimeMs: number
  peers: number
  weixin: {
    enabled: boolean
    connected: boolean
    detail: string
    hasToken: boolean
    account: string
    lastEventAt: number | null
    /** 最近一次成功长轮询；与 lastEventAt 配合可区分「没人发消息」和「轮询停了」。 */
    lastPollAt: number | null
    pollCount: number
    lastError: string | null
  }
  qq: {
    enabled: boolean
    configured: boolean
    connected: boolean
    detail: string
    appId: string
    sandbox: boolean
    lastEventAt: number | null
  }
  security: {
    owners: number
    privateMode: string
    groupMode: string
    pairing: boolean
  }
  qr: {
    available: boolean
    updatedAt: number | null
  }
  notify: {
    enabled: boolean
    channels: string[]
    progress: boolean
    completion: boolean
    subagents: boolean
    minIntervalMs: number
    sent: number
    lastAt: number | null
    lastError: string | null
    activeSubagents: number
  }
}

export interface StatusInput {
  version: string
  config: LinkConfig
  store: Store
  security: Security
  listAdapters: () => ChannelAdapter[]
  startedAt: number
  qrPath: string
  /** 自动通知的发送统计（可选，测试桩可省略）。 */
  getNotify?: () => { sent: number; lastAt: number; lastError?: string; activeSubagents: number }
}

export interface StatusHooks {
  /** 清空微信登录态并重新进入扫码流程。 */
  resetWeixin: () => Promise<{ ok: boolean; error?: string }>
  /** 保存 QQ AppID/AppSecret 并热重启 QQ 适配器。 */
  saveQq: (input: { appId: string; clientSecret: string }) => Promise<{ ok: boolean; error?: string }>
  /** 保存通知设置并立即生效；返回保存后的通知配置。 */
  saveNotify: (settings: NotifySettings) => Promise<{ ok: boolean; error?: string; notify?: StatusReport['notify'] }>
}

/** 汇总为面板需要的只读状态；不包含 token / AppSecret / 消息正文。 */
export function buildStatusReport(input: StatusInput): StatusReport {
  const { config, store, security, startedAt, qrPath } = input
  const adapters = input.listAdapters()
  const weixinAdapter = adapters.find(adapter => adapter.channel === 'weixin')
  const qqAdapter = adapters.find(adapter => adapter.channel === 'qq')
  const weixinStatus = weixinAdapter?.status()
  const qqStatus = qqAdapter?.status()
  const saved = store.bot('weixin')

  let qrUpdatedAt: number | null = null
  try {
    qrUpdatedAt = fs.statSync(qrPath).mtimeMs
  } catch {
    qrUpdatedAt = null
  }

  const ownerCount = new Set([
    ...security.allowList('owners', 'weixin'),
    ...security.allowList('owners', 'qq'),
  ]).size
  const notifyStats = input.getNotify?.()

  return {
    ok: true,
    version: input.version,
    uptimeMs: Math.max(0, Date.now() - startedAt),
    peers: store.peerCount(),
    weixin: {
      enabled: config.weixin.enabled,
      connected: weixinStatus?.connected === true,
      detail: weixinStatus?.detail ?? (config.weixin.enabled ? '未启动' : '未启用'),
      hasToken: typeof saved?.token === 'string' && saved.token !== '',
      account: saved?.ilinkBotId !== undefined ? shortId(saved.ilinkBotId, 4) : '',
      lastEventAt: weixinStatus?.lastEventAt ?? null,
      lastPollAt: weixinStatus?.lastPollAt ?? null,
      pollCount: weixinStatus?.pollCount ?? 0,
      lastError: weixinStatus?.lastError ?? null,
    },
    qq: {
      enabled: config.qq.enabled,
      configured: config.qq.appId !== '' && (config.qq.clientSecret !== '' || config.qq.token !== ''),
      connected: qqStatus?.connected === true,
      detail: qqStatus?.detail ?? (config.qq.enabled ? '未启动' : '未启用'),
      appId: config.qq.appId,
      sandbox: config.qq.sandbox,
      lastEventAt: qqStatus?.lastEventAt ?? null,
    },
    security: {
      owners: ownerCount,
      privateMode: config.security.privateMode,
      groupMode: config.security.groupMode,
      pairing: config.security.pairing,
    },
    qr: {
      available: qrUpdatedAt !== null,
      updatedAt: qrUpdatedAt,
    },
    notify: {
      enabled: config.notify.enabled,
      channels: [...config.notify.channels],
      progress: config.notify.progress,
      completion: config.notify.completion,
      subagents: config.notify.subagents,
      minIntervalMs: config.notify.minIntervalMs,
      sent: notifyStats?.sent ?? 0,
      lastAt: notifyStats !== undefined && notifyStats.lastAt > 0 ? notifyStats.lastAt : null,
      lastError: notifyStats?.lastError ?? null,
      activeSubagents: notifyStats?.activeSubagents ?? 0,
    },
  }
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (typeof address !== 'string' || address === '') return false
  const bare = address.startsWith('::ffff:') ? address.slice(7) : address
  if (bare === '::1' || bare === 'localhost') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare)
}

function hostNameOf(header: string | undefined): string {
  if (typeof header !== 'string' || header === '') return ''
  if (header.startsWith('[')) return header.slice(1, header.indexOf(']'))
  const colon = header.lastIndexOf(':')
  return colon === -1 ? header : header.slice(0, colon)
}

function loopbackRequest(req: IncomingMessage): boolean {
  return isLoopbackAddress(req.socket.remoteAddress ?? undefined) && isLoopbackAddress(hostNameOf(req.headers.host))
}

/** 读接口：回环 GET/HEAD。 */
function screenRead(req: IncomingMessage): string | undefined {
  if (req.method !== 'GET' && req.method !== 'HEAD') return 'method-not-allowed'
  if (!loopbackRequest(req)) return 'forbidden'
  return undefined
}

/** 写接口：回环 + JSON POST + 同源 Origin。 */
function screenWrite(req: IncomingMessage): string | undefined {
  if (req.method !== 'POST') return 'method-not-allowed'
  if (!loopbackRequest(req)) return 'forbidden'
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin !== '') {
    const host = req.headers.host ?? ''
    if (origin !== `http://${host}` && origin !== `https://${host}`) return 'forbidden'
  }
  const type = req.headers['content-type'] ?? ''
  if (!String(type).toLowerCase().startsWith('application/json')) return 'unsupported-media-type'
  return undefined
}

async function readJson(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) throw new Error('body-too-large')
    chunks.push(buffer)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(value))
}

function sendText(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
  })
  res.end(body)
}

function refusalStatus(reason: string): number {
  if (reason === 'forbidden') return 403
  if (reason === 'unsupported-media-type') return 415
  return 405
}

/**
 * 注册状态、二维码与两个写操作路由；返回是否已挂到 webServer。
 * webServer 可能晚于插件就绪，因此同时尝试立即注册与 inject 等待。
 */
export function registerStatusRoutes(ctx: DshContext, input: StatusInput, hooks: StatusHooks): boolean {
  const attach = (server: WebServerLike): boolean => {
    if (typeof server?.register !== 'function') return false
    const install = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): void => {
      const route = { kind: 'exact' as const, path, handler }
      if (typeof ctx.effect === 'function') ctx.effect(() => server.register(route))
      else server.register(route)
    }

    install(STATUS_PATH, (req, res) => {
      const refused = screenRead(req)
      if (refused !== undefined) return sendJson(res, refusalStatus(refused), { ok: false, error: refused })
      sendJson(res, 200, buildStatusReport(input))
    })

    install(QR_PATH, (req, res) => {
      const refused = screenRead(req)
      if (refused !== undefined) return sendJson(res, refusalStatus(refused), { ok: false, error: refused })
      try {
        const svg = fs.readFileSync(input.qrPath, 'utf8')
        sendText(res, 200, svg, 'image/svg+xml; charset=utf-8')
      } catch {
        sendJson(res, 404, { ok: false, error: 'qr-not-ready' })
      }
    })

    install(WEIXIN_RESET_PATH, async (req, res) => {
      const refused = screenWrite(req)
      if (refused !== undefined) return sendJson(res, refusalStatus(refused), { ok: false, error: refused })
      try {
        const result = await hooks.resetWeixin()
        sendJson(res, result.ok ? 200 : 500, result)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: (error as Error).message })
      }
    })

    install(QQ_CONFIG_PATH, async (req, res) => {
      const refused = screenWrite(req)
      if (refused !== undefined) return sendJson(res, refusalStatus(refused), { ok: false, error: refused })
      let body: any
      try {
        body = await readJson(req)
      } catch (error) {
        return sendJson(res, 400, { ok: false, error: (error as Error).message })
      }
      const appId = typeof body?.appId === 'string' ? body.appId.trim() : ''
      const clientSecret = typeof body?.clientSecret === 'string' ? body.clientSecret.trim() : ''
      if (appId === '') return sendJson(res, 400, { ok: false, error: 'appId-required' })
      try {
        const result = await hooks.saveQq({ appId, clientSecret })
        sendJson(res, result.ok ? 200 : 500, result)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: (error as Error).message })
      }
    })

    install(NOTIFY_CONFIG_PATH, async (req, res) => {
      const refused = screenWrite(req)
      if (refused !== undefined) return sendJson(res, refusalStatus(refused), { ok: false, error: refused })
      let body: any
      try {
        body = await readJson(req)
      } catch (error) {
        return sendJson(res, 400, { ok: false, error: (error as Error).message })
      }
      if (body === null || typeof body !== 'object') return sendJson(res, 400, { ok: false, error: 'invalid-body' })
      const patch: NotifySettings = {}
      for (const key of ['enabled', 'progress', 'completion', 'subagents'] as const) {
        if (body[key] === undefined) continue
        if (typeof body[key] !== 'boolean') return sendJson(res, 400, { ok: false, error: `invalid-${key}` })
        patch[key] = body[key]
      }
      if (body.channels !== undefined) {
        if (!Array.isArray(body.channels)) return sendJson(res, 400, { ok: false, error: 'invalid-channels' })
        const channels: ChannelName[] = body.channels.filter((item: unknown): item is ChannelName => item === 'weixin' || item === 'qq')
        if (channels.length === 0 || channels.length !== body.channels.length) {
          return sendJson(res, 400, { ok: false, error: 'invalid-channels' })
        }
        patch.channels = [...new Set(channels)]
      }
      if (body.minIntervalMs !== undefined) {
        const value = Number(body.minIntervalMs)
        if (!Number.isInteger(value) || value < 5000 || value > 600_000) {
          return sendJson(res, 400, { ok: false, error: 'invalid-min-interval' })
        }
        patch.minIntervalMs = value
      }
      if (Object.keys(patch).length === 0) return sendJson(res, 400, { ok: false, error: 'empty-settings' })
      try {
        const result = await hooks.saveNotify(patch)
        sendJson(res, result.ok ? 200 : 500, result)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: (error as Error).message })
      }
    })
    return true
  }

  const immediate = typeof ctx.get === 'function' ? (ctx.get('webServer') as WebServerLike | undefined) : undefined
  if (immediate !== undefined && attach(immediate)) return true

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scope => {
      attach(scope.webServer as WebServerLike)
    })
  }
  return false
}

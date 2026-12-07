/**
 * 状态面板的数据通道：只暴露非敏感状态与微信二维码 SVG。
 *
 * 路由是 exact 且位于 RPC 前缀之外，因此处理器自己做回环校验：
 * 只接受 GET，且 socket 远端地址与 Host 头都必须是回环地址。
 */

import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ChannelAdapter, ClawConfig, DshContext } from './types.js'
import type { Security } from './security.js'
import type { Store } from './store.js'
import { shortId } from './render.js'

export const STATUS_PATH = '/api/dsh-plugin-claw/status'
export const QR_PATH = '/api/dsh-plugin-claw/wechat-qr.svg'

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
}

export interface StatusInput {
  version: string
  config: ClawConfig
  store: Store
  security: Security
  adapters: ChannelAdapter[]
  startedAt: number
  qrPath: string
}

/** 汇总为面板需要的只读状态；不包含 token / AppSecret / 消息正文。 */
export function buildStatusReport(input: StatusInput): StatusReport {
  const { config, store, security, adapters, startedAt, qrPath } = input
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

/** 只放行回环来源的 GET；否则返回拒绝原因。 */
function screen(req: IncomingMessage): string | undefined {
  if (req.method !== 'GET' && req.method !== 'HEAD') return 'method-not-allowed'
  const peer = isLoopbackAddress(req.socket.remoteAddress ?? undefined)
  const host = isLoopbackAddress(hostNameOf(req.headers.host))
  if (!peer || !host) return 'forbidden'
  return undefined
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

/**
 * 注册状态与二维码路由；返回是否已挂到 webServer。
 * webServer 可能晚于插件就绪，因此同时尝试立即注册与 inject 等待。
 */
export function registerStatusRoutes(ctx: DshContext, input: StatusInput): boolean {
  const attach = (server: WebServerLike): boolean => {
    if (typeof server?.register !== 'function') return false
    const install = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>): void => {
      const route = { kind: 'exact' as const, path, handler }
      if (typeof ctx.effect === 'function') ctx.effect(() => server.register(route))
      else server.register(route)
    }

    install(STATUS_PATH, (req, res) => {
      const refused = screen(req)
      if (refused !== undefined) return sendJson(res, refused === 'forbidden' ? 403 : 405, { ok: false, error: refused })
      sendJson(res, 200, buildStatusReport(input))
    })

    install(QR_PATH, (req, res) => {
      const refused = screen(req)
      if (refused !== undefined) return sendJson(res, refused === 'forbidden' ? 403 : 405, { ok: false, error: refused })
      try {
        const svg = fs.readFileSync(input.qrPath, 'utf8')
        sendText(res, 200, svg, 'image/svg+xml; charset=utf-8')
      } catch {
        sendJson(res, 404, { ok: false, error: 'qr-not-ready' })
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

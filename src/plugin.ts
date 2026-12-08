/**
 * Host 插件入口的装配层：配置 → 状态 → 权限 → Bridge → 适配器。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeConfig } from './config.js'
import { Store } from './store.js'
import { Security } from './security.js'
import { Bridge } from './bridge.js'
import { applyStoredOverrides, applyStoredNotify } from './runtime-config.js'
import { LinkWorkspace } from './workspace.js'
import type { WorkspaceRegistryLike } from './workspace.js'
import { registerLinkPushTool } from './tool.js'
import { WeixinAdapter } from './channels/weixin.js'
import { QqOfficialAdapter } from './channels/qq-official.js'
import { registerStatusRoutes } from './status-routes.js'
import type { StatusReport } from './status-routes.js'
import type { ChannelAdapter, DshContext, DshLogger, NotifySettings } from './types.js'

/** DSH 的家目录；与 profile 目录区分开。 */
export function resolveDshHome(): string {
  return process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
}

/** 兼容 ctx.logger 的函数式与对象式两种形态。 */
function createLog(ctx: DshContext): (message: string) => void {
  let logger: DshLogger | undefined
  try {
    const raw = ctx.logger
    logger = typeof raw === 'function' ? raw('dsh-plugin-link') : raw
  } catch {
    logger = undefined
  }
  return message => {
    const text = String(message)
    if (logger?.info !== undefined) logger.info(text)
    else console.log(`[dsh-plugin-link] ${text}`)
  }
}

/** 读取包版本，供状态面板展示。 */
function readVersion(): string {
  try {
    const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }
    return manifest.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** 取可选的 workspaceRegistry；宿主没挂载该功能时返回 undefined。 */
function resolveWorkspaceRegistry(ctx: DshContext): WorkspaceRegistryLike | undefined {
  if (typeof ctx.get !== 'function') return undefined
  try {
    const candidate = ctx.get('workspaceRegistry') as WorkspaceRegistryLike | undefined
    return typeof candidate?.create === 'function' ? candidate : undefined
  } catch {
    return undefined
  }
}

/**
 * 旧版状态目录改名迁移，保住已扫码的登录态与 peer 映射。
 * 只在默认目录下迁移；用户自定义 stateDir 时不动任何目录。
 */
function migrateLegacyStateDir(stateDir: string, log: (message: string) => void): void {
  if (path.basename(stateDir) !== 'dsh-plugin-link') return
  const legacy = path.join(path.dirname(stateDir), 'dsh-plugin-claw')
  if (fs.existsSync(stateDir) || !fs.existsSync(legacy)) return
  try {
    fs.renameSync(legacy, stateDir)
    log('已迁移旧状态目录：dsh-plugin-claw → dsh-plugin-link')
  } catch (error) {
    try {
      fs.cpSync(legacy, stateDir, { recursive: true })
      log(`旧状态目录已复制（rename 失败：${(error as Error).message}）`)
    } catch (copyError) {
      log(`旧状态目录迁移失败：${(copyError as Error).message}`)
    }
  }
}

/**
 * 启动插件。
 * @returns 卸载函数。
 */
export function applyPlugin(ctx: DshContext, rawConfig: unknown): () => void {
  const config = normalizeConfig(rawConfig)
  const log = createLog(ctx)

  // 先停上一代（含改名前的旧键），再迁移/写入状态目录，避免旧适配器继续写二维码。
  const registry = globalThis as typeof globalThis & {
    __dshPluginLinkDispose?: () => Promise<void>
    __dshPluginLinkAdapters?: ChannelAdapter[]
    __dshClawDispose?: () => Promise<void>
    __dshClawAdapters?: ChannelAdapter[]
  }
  const previousAdapterKeys = ['__dshPluginLinkAdapters', '__dshClawAdapters'] as const
  for (const key of previousAdapterKeys) {
    const previousAdapters = registry[key]
    if (previousAdapters !== undefined) {
      for (const adapter of previousAdapters) void adapter.stop()
      delete registry[key]
    }
  }
  if (registry.__dshPluginLinkDispose !== undefined) void registry.__dshPluginLinkDispose()
  if (registry.__dshClawDispose !== undefined) void registry.__dshClawDispose()

  const stateDir = config.stateDir === '' ? path.join(resolveDshHome(), 'dsh-plugin-link') : config.stateDir
  migrateLegacyStateDir(stateDir, log)
  fs.mkdirSync(stateDir, { recursive: true })

  const store = new Store(path.join(stateDir, 'state.json'), log)
  // 面板保存过的渠道配置覆盖 bundle patch；状态文件里没有的字段仍用 patch。
  applyStoredOverrides(config, store)
  // 通知设置同理：面板保存一次后重启仍然生效。
  applyStoredNotify(config, store)

  const security = new Security(config, store, log)
  // 新会话的 cwd 决定侧边栏分组：默认指向 <DSH_HOME>/link 的 Link 工作区。
  const linkWorkspace = new LinkWorkspace({
    cwd: config.cwd,
    enabled: config.autoWorkspace,
    directory: path.join(resolveDshHome(), 'link'),
    title: 'Link',
    registry: () => resolveWorkspaceRegistry(ctx),
    log,
  })
  const bridge = new Bridge({
    ctx,
    config,
    store,
    security,
    log,
    resolveSessionTarget: () => linkWorkspace.resolveTarget(),
    workspaceLabel: cwd => {
      if (cwd === undefined || cwd === '') return '未知工区'
      if (path.resolve(cwd) === path.resolve(path.join(resolveDshHome(), 'link'))) return 'Link'
      const base = path.basename(cwd)
      return base === '' ? cwd : base
    },
    resolveSessionTitle: session => {
      try {
        const service = typeof ctx.get === 'function'
          ? ctx.get('sessionTitle') as { get?: (value: unknown) => { title?: string } | undefined } | undefined
          : undefined
        const title = service?.get?.(session)?.title
        return typeof title === 'string' && title.trim() !== '' ? title.trim() : undefined
      } catch {
        return undefined
      }
    },
  })
  // 启动时就建好工区：侧边栏立刻出现 Link 分组，第一条消息也直接落进去。
  // 顺带把已有的 peer 会话补挂进去（cwd 不匹配的旧会话会被忽略）。
  void linkWorkspace.resolveTarget()
    .then(() => linkWorkspace.attachExisting(store.peerSessionIds()))
    .catch(error => log(`Link 工作区准备失败：${(error as Error).message}`))
  // 主动推送工具：任意本地会话都可调用，只向已记录且已授权的 peer 发送。
  registerLinkPushTool(ctx, request => bridge.push(request), log)

  const adapters: ChannelAdapter[] = []
  if (config.weixin.enabled) adapters.push(new WeixinAdapter({ config, store, log, stateDir }))
  if (config.qq.enabled) adapters.push(new QqOfficialAdapter({ config: config.qq, log }))

  const dispose = (): Promise<void> => {
    if (registry.__dshPluginLinkDispose === dispose) delete registry.__dshPluginLinkDispose
    return bridge.stop()
  }
  registry.__dshPluginLinkDispose = dispose

  const qrPath = path.join(stateDir, 'wechat-qr.svg')

  const hooks = {
    resetWeixin: async (): Promise<{ ok: boolean; error?: string }> => {
      store.setBot('weixin', { token: '' })
      config.weixin.token = ''
      config.weixin.enabled = true
      await bridge.setAdapter(new WeixinAdapter({ config, store, log, stateDir }))
      log('微信登录已重置，等待扫码')
      return { ok: true }
    },
    saveQq: async ({ appId, clientSecret }: { appId: string; clientSecret: string }): Promise<{ ok: boolean; error?: string }> => {
      const secret = clientSecret !== '' ? clientSecret : (store.bot('qq')?.clientSecret ?? config.qq.clientSecret)
      if (secret === '') return { ok: false, error: 'clientSecret-required' }
      store.setBot('qq', { appId, clientSecret: secret, enabled: true })
      config.qq.appId = appId
      config.qq.clientSecret = secret
      config.qq.enabled = true
      config.qq.token = ''
      await bridge.setAdapter(new QqOfficialAdapter({ config: config.qq, log }))
      log('QQ 配置已保存并重新连接')
      return { ok: true }
    },
    saveNotify: async (settings: NotifySettings): Promise<{ ok: boolean; error?: string; notify?: StatusReport['notify'] }> => {
      store.setNotifySettings(settings)
      applyStoredNotify(config, store)
      const stats = bridge.notifyStats()
      return {
        ok: true,
        notify: {
          enabled: config.notify.enabled,
          channels: [...config.notify.channels],
          progress: config.notify.progress,
          completion: config.notify.completion,
          subagents: config.notify.subagents,
          minIntervalMs: config.notify.minIntervalMs,
          sent: stats.sent,
          lastAt: stats.lastAt > 0 ? stats.lastAt : null,
          lastError: stats.lastError ?? null,
          activeSubagents: stats.activeSubagents,
        },
      }
    },
  }

  const statusInput = (): Parameters<typeof registerStatusRoutes>[1] => ({
    version: readVersion(),
    config,
    store,
    security,
    listAdapters: () => bridge.listAdapters(),
    getNotify: () => bridge.notifyStats(),
    startedAt: Date.now(),
    qrPath,
  })

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      bridge.start(adapters)
      const wired = registerStatusRoutes(ctx, statusInput(), hooks)
      log(`状态目录：${stateDir}${wired ? '' : '（等待 webServer，稍后注册状态路由）'}`)
      return dispose
    })
    return () => {}
  }

  bridge.start(adapters)
  registerStatusRoutes(ctx, statusInput(), hooks)
  log(`状态目录：${stateDir}`)
  return () => {
    void dispose()
  }
}

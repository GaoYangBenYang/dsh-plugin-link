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
import { WeixinAdapter } from './channels/weixin.js'
import { QqOfficialAdapter } from './channels/qq-official.js'
import { registerStatusRoutes } from './status-routes.js'
import type { ChannelAdapter, DshContext, DshLogger } from './types.js'

/** DSH 的家目录；与 profile 目录区分开。 */
export function resolveDshHome(): string {
  return process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
}

/** 兼容 ctx.logger 的函数式与对象式两种形态。 */
function createLog(ctx: DshContext): (message: string) => void {
  let logger: DshLogger | undefined
  try {
    const raw = ctx.logger
    logger = typeof raw === 'function' ? raw('dsh-plugin-claw') : raw
  } catch {
    logger = undefined
  }
  return message => {
    const text = String(message)
    if (logger?.info !== undefined) logger.info(text)
    else console.log(`[dsh-plugin-claw] ${text}`)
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

/**
 * 启动插件。
 * @returns 卸载函数。
 */
export function applyPlugin(ctx: DshContext, rawConfig: unknown): () => void {
  const config = normalizeConfig(rawConfig)
  const log = createLog(ctx)
  const stateDir = config.stateDir === '' ? path.join(resolveDshHome(), 'dsh-plugin-claw') : config.stateDir
  fs.mkdirSync(stateDir, { recursive: true })

  const store = new Store(path.join(stateDir, 'state.json'), log)
  const security = new Security(config, store, log)
  const bridge = new Bridge({ ctx, config, store, security, log })

  const adapters: ChannelAdapter[] = []
  if (config.weixin.enabled) adapters.push(new WeixinAdapter({ config, store, log, stateDir }))
  if (config.qq.enabled) adapters.push(new QqOfficialAdapter({ config: config.qq, log }))

  // HMR 会先加载新代再卸载旧代；用 globalThis 登记，确保同一渠道只有一代理在跑，
  // 避免两个实例抢同一个 bot、并用已失效的 Cordis 上下文处理消息。
  const registry = globalThis as typeof globalThis & { __dshClawAdapters?: ChannelAdapter[] }
  const previous = registry.__dshClawAdapters
  if (previous !== undefined) {
    for (const adapter of previous) void adapter.stop()
  }
  registry.__dshClawAdapters = adapters

  const dispose = (): Promise<void> => {
    if (registry.__dshClawAdapters === adapters) delete registry.__dshClawAdapters
    return bridge.stop()
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      bridge.start(adapters)
      const wired = registerStatusRoutes(ctx, {
        version: readVersion(),
        config,
        store,
        security,
        adapters,
        startedAt: Date.now(),
        qrPath: path.join(stateDir, 'wechat-qr.svg'),
      })
      log(`状态目录：${stateDir}${wired ? '' : '（等待 webServer，稍后注册状态路由）'}`)
      return dispose
    })
    return () => {}
  }

  bridge.start(adapters)
  registerStatusRoutes(ctx, {
    version: readVersion(),
    config,
    store,
    security,
    adapters,
    startedAt: Date.now(),
    qrPath: path.join(stateDir, 'wechat-qr.svg'),
  })
  log(`状态目录：${stateDir}`)
  return () => {
    void dispose()
  }
}

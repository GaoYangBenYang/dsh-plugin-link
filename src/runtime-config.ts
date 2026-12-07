/**
 * 面板里保存的渠道配置覆盖 bundle patch 的默认值。
 *
 * 只覆盖用户显式保存过的字段；状态文件里的 AppSecret 不回传、不打日志。
 */

import type { LinkConfig } from './types.js'
import type { Store } from './store.js'

export function applyStoredOverrides(config: LinkConfig, store: Store): void {
  const saved = store.bot('qq')
  if (saved === undefined) return
  if (typeof saved.appId === 'string' && saved.appId !== '') config.qq.appId = saved.appId
  if (typeof saved.clientSecret === 'string' && saved.clientSecret !== '') config.qq.clientSecret = saved.clientSecret
  if (typeof saved.sandbox === 'boolean') config.qq.sandbox = saved.sandbox
  if (saved.enabled === true) config.qq.enabled = true
}

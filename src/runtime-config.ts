/**
 * 面板里保存的渠道配置覆盖 bundle patch 的默认值。
 *
 * 只覆盖用户显式保存过的字段；状态文件里的 AppSecret 不回传、不打日志。
 */

import type { ChannelName, LinkConfig } from './types.js'
import type { Store } from './store.js'

export function applyStoredOverrides(config: LinkConfig, store: Store): void {
  const saved = store.bot('qq')
  if (saved === undefined) return
  if (typeof saved.appId === 'string' && saved.appId !== '') config.qq.appId = saved.appId
  if (typeof saved.clientSecret === 'string' && saved.clientSecret !== '') config.qq.clientSecret = saved.clientSecret
  if (typeof saved.sandbox === 'boolean') config.qq.sandbox = saved.sandbox
  if (saved.enabled === true) config.qq.enabled = true
}

/** 应用面板保存过的通知设置；只覆盖显式保存过的字段。 */
export function applyStoredNotify(config: LinkConfig, store: Store): void {
  const saved = store.notifySettings()
  if (saved === undefined) return
  const notify = config.notify
  if (typeof saved.enabled === 'boolean') notify.enabled = saved.enabled
  if (typeof saved.progress === 'boolean') notify.progress = saved.progress
  if (typeof saved.completion === 'boolean') notify.completion = saved.completion
  if (typeof saved.subagents === 'boolean') notify.subagents = saved.subagents
  if (Array.isArray(saved.channels)) {
    const channels = saved.channels.filter((item): item is ChannelName => item === 'weixin' || item === 'qq')
    if (channels.length > 0) notify.channels = [...new Set(channels)]
  }
  if (typeof saved.minIntervalMs === 'number' && Number.isInteger(saved.minIntervalMs)) {
    notify.minIntervalMs = Math.min(600_000, Math.max(5000, saved.minIntervalMs))
  }
}

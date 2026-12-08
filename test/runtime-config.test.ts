import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../src/config.js'
import { applyStoredOverrides, applyStoredNotify } from '../src/runtime-config.js'
import type { Store } from '../src/store.js'

function storeWith(bot: any): Store {
  return { bot: () => bot } as unknown as Store
}

function notifyStore(settings: any): Store {
  return { notifySettings: () => settings } as unknown as Store
}

test('状态文件里的 QQ 配置覆盖 patch', () => {
  const config = normalizeConfig({ qq: { enabled: false, appId: '', clientSecret: '' } })
  applyStoredOverrides(config, storeWith({ appId: '1024', clientSecret: 's3cret', enabled: true, sandbox: true }))
  assert.equal(config.qq.appId, '1024')
  assert.equal(config.qq.clientSecret, 's3cret')
  assert.equal(config.qq.enabled, true)
  assert.equal(config.qq.sandbox, true)
})

test('没有保存过时不覆盖', () => {
  const config = normalizeConfig({ qq: { enabled: false, appId: 'patch-app' } })
  applyStoredOverrides(config, storeWith(undefined))
  assert.equal(config.qq.appId, 'patch-app')
  assert.equal(config.qq.enabled, false)
})

test('空字段不覆盖已有值', () => {
  const config = normalizeConfig({ qq: { appId: 'patch-app', clientSecret: 'patch-secret' } })
  applyStoredOverrides(config, storeWith({ appId: '', clientSecret: '' }))
  assert.equal(config.qq.appId, 'patch-app')
  assert.equal(config.qq.clientSecret, 'patch-secret')
})

test('状态文件里的通知设置覆盖 patch 并把间隔夹在允许范围内', () => {
  const config = normalizeConfig({ notify: { enabled: false, channels: ['weixin'] } })
  applyStoredNotify(config, notifyStore({
    enabled: true,
    channels: ['qq', 'qq'],
    progress: false,
    completion: false,
    subagents: false,
    minIntervalMs: 1000,
  }))
  assert.equal(config.notify.enabled, true)
  assert.deepEqual(config.notify.channels, ['qq'])
  assert.equal(config.notify.progress, false)
  assert.equal(config.notify.completion, false)
  assert.equal(config.notify.subagents, false)
  assert.equal(config.notify.minIntervalMs, 5000)
})

test('没有保存过通知设置时不覆盖 patch', () => {
  const config = normalizeConfig({ notify: { enabled: true, channels: ['weixin', 'qq'], subagents: true } })
  applyStoredNotify(config, notifyStore(undefined))
  assert.deepEqual(config.notify.channels, ['weixin', 'qq'])
  assert.equal(config.notify.subagents, true)
})

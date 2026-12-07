import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../src/config.js'
import { applyStoredOverrides } from '../src/runtime-config.js'
import type { Store } from '../src/store.js'

function storeWith(bot: any): Store {
  return { bot: () => bot } as unknown as Store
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

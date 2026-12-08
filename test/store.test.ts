import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store } from '../src/store.js'

function temporaryFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-store-'))
  return path.join(dir, 'state.json')
}

test('peer 映射与机器人凭据可以跨实例恢复', () => {
  const file = temporaryFile()
  const store = new Store(file, () => {})
  store.setPeer('weixin:bot:dm:u1', { sessionId: 'session-1' })
  store.setBot('weixin', { token: 't', baseUrl: 'https://example.test' })
  store.close()

  const restored = new Store(file, () => {})
  assert.equal(restored.peer('weixin:bot:dm:u1')?.sessionId, 'session-1')
  assert.equal(restored.bot('weixin')?.token, 't')
  restored.close()
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('markSeen 在窗口内拒绝重复消息', () => {
  const file = temporaryFile()
  const store = new Store(file, () => {})
  assert.equal(store.markSeen('weixin:m1'), true)
  assert.equal(store.markSeen('weixin:m1'), false)
  assert.equal(store.markSeen('weixin:m2'), true)
  store.close()
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('通知设置跨实例恢复', () => {
  const file = temporaryFile()
  const store = new Store(file, () => {})
  store.setNotifySettings({ enabled: true, channels: ['weixin', 'qq'], subagents: false, minIntervalMs: 120000 })
  store.close()

  const restored = new Store(file, () => {})
  assert.deepEqual(restored.notifySettings(), {
    enabled: true,
    channels: ['weixin', 'qq'],
    subagents: false,
    minIntervalMs: 120000,
  })
  restored.close()
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('损坏的状态文件回退为空状态', () => {
  const file = temporaryFile()
  fs.writeFileSync(file, '{not json', 'utf8')
  const store = new Store(file, () => {})
  assert.equal(store.peer('x'), undefined)
  store.close()
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

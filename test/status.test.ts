import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { buildStatusReport } from '../src/status-routes.js'
import { normalizeConfig } from '../src/config.js'
import { Security } from '../src/security.js'
import type { ChannelAdapter, ClawConfig, InboundMessage, OutboundPeer } from '../src/types.js'
import type { Store } from '../src/store.js'

function fakeStore(): Store {
  const securityState = { owners: { weixin: ['u1'] }, privateAllow: {}, groupAllow: {}, pairings: {} }
  return {
    peerCount: () => 2,
    bot: () => ({ token: 'secret-token', ilinkBotId: 'bot-123456789' }),
    security: () => securityState,
    flush() {},
  } as unknown as Store
}

function fakeAdapter(channel: 'weixin' | 'qq', connected: boolean): ChannelAdapter {
  return {
    channel,
    capabilities: { maxChars: 100, sendIntervalMs: 0, groups: true, images: true },
    onMessage(_handler: (message: InboundMessage) => void | Promise<void>) {},
    async start() {},
    async stop() {},
    async sendText(_peer: OutboundPeer, _text: string) {},
    status: () => ({ connected, detail: connected ? '轮询中' : '未启动', lastEventAt: 123 }),
  }
}

test('状态报告只包含非敏感字段', () => {
  const config: ClawConfig = normalizeConfig({})
  const store = fakeStore()
  const security = new Security(config, store, () => {})
  const report = buildStatusReport({
    version: 'test',
    config,
    store,
    security,
    listAdapters: () => [fakeAdapter('weixin', true)],
    startedAt: Date.now() - 60_000,
    qrPath: path.join(os.tmpdir(), 'missing-qr.svg'),
  })

  assert.equal(report.ok, true)
  assert.equal(report.weixin.connected, true)
  assert.equal(report.weixin.hasToken, true)
  assert.equal(report.qq.enabled, false)
  assert.equal(report.peers, 2)
  assert.equal(report.qr.available, false)

  const serialized = JSON.stringify(report)
  assert.ok(!serialized.includes('secret-token'))
  assert.ok(!serialized.includes('bot-123456789'))
  assert.ok(!serialized.includes('clientSecret'))
})

test('未登录时报告 hasToken=false 且二维码可用', () => {
  const config: ClawConfig = normalizeConfig({})
  const store = {
    peerCount: () => 0,
    bot: () => undefined,
    security: () => ({ owners: {}, privateAllow: {}, groupAllow: {}, pairings: {} }),
    flush() {},
  } as unknown as Store
  const security = new Security(config, store, () => {})

  const qrPath = path.join(os.tmpdir(), `claw-qr-${process.pid}.svg`)
  fs.writeFileSync(qrPath, '<svg/>')
  try {
    const report = buildStatusReport({
      version: 'test',
      config,
      store,
      security,
      listAdapters: () => [],
      startedAt: Date.now(),
      qrPath,
    })
    assert.equal(report.weixin.hasToken, false)
    assert.equal(report.qr.available, true)
    assert.equal(typeof report.qr.updatedAt, 'number')
  } finally {
    fs.rmSync(qrPath, { force: true })
  }
})

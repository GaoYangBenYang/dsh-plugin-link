import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../src/config.js'
import { Security } from '../src/security.js'
import type { InboundMessage } from '../src/types.js'
import type { Store } from '../src/store.js'

function fakeStore(): Store {
  const state = { owners: {}, privateAllow: {}, groupAllow: {}, pairings: {} }
  return {
    state,
    security: () => state,
    flush() {},
  } as unknown as Store
}

function message(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'qq',
    account: 'bot',
    messageId: 'm1',
    peer: { kind: 'private', id: '2' },
    userId: '2',
    userName: '测试',
    text: '你好',
    images: [],
    mentionSelf: true,
    ...overrides,
  }
}

test('owner 在所有会话类型里都是 owner', () => {
  const config = normalizeConfig({ security: { owners: { qq: ['10001'] } } })
  const security = new Security(config, fakeStore(), () => {})
  assert.equal(security.roleOf(message({ userId: '10001' })).role, 'owner')
  assert.equal(security.roleOf(message({ userId: '10001', peer: { kind: 'group', id: 'g1' } })).role, 'owner')
})

test('私聊默认拒绝陌生人', () => {
  const security = new Security(normalizeConfig({}), fakeStore(), () => {})
  assert.equal(security.roleOf(message()).role, 'none')
})

test('配对码批准后成为 member', () => {
  const security = new Security(normalizeConfig({}), fakeStore(), () => {})
  const pairing = security.startPairing(message({ userName: '小明' }))
  assert.ok(pairing)
  assert.match(pairing.code, /^\d{6}$/)
  assert.equal(security.roleOf(message()).role, 'none')

  const approved = security.approve(pairing.code)
  assert.equal(approved.ok, true)
  assert.equal(security.roleOf(message()).role, 'member')
  assert.equal(security.approve(pairing.code).ok, false)
})

test('过期配对码不可用', () => {
  const security = new Security(normalizeConfig({}), fakeStore(), () => {})
  const pairing = security.startPairing(message(), { ttlMs: -1 })
  assert.ok(pairing)
  assert.equal(security.approve(pairing.code).ok, false)
})

test('群聊只在白名单群内放行', () => {
  const config = normalizeConfig({ security: { groupAllow: { qq: ['g1'] } } })
  const security = new Security(config, fakeStore(), () => {})
  assert.equal(security.roleOf(message({ peer: { kind: 'group', id: 'g1' } })).role, 'member')
  assert.equal(security.roleOf(message({ peer: { kind: 'group', id: 'g2' } })).role, 'none')
})

test('首个私聊者引导为管理员，且只发生一次', () => {
  const security = new Security(normalizeConfig({}), fakeStore(), () => {})
  assert.equal(security.roleOf(message()).role, 'none')
  assert.equal(security.claimBootstrapOwner(message()), true)
  assert.equal(security.roleOf(message()).role, 'owner')
  assert.equal(security.claimBootstrapOwner(message({ userId: '3', peer: { kind: 'private', id: '3' } })), false)
})

test('关闭 bootstrapOwner 时不会自动授权', () => {
  const config = normalizeConfig({ security: { bootstrapOwner: false } })
  const security = new Security(config, fakeStore(), () => {})
  assert.equal(security.claimBootstrapOwner(message()), false)
  assert.equal(security.roleOf(message()).role, 'none')
})

test('privateMode=open 时陌生私聊可用但有标记', () => {
  const config = normalizeConfig({ security: { privateMode: 'open' } })
  const security = new Security(config, fakeStore(), () => {})
  const result = security.roleOf(message())
  assert.equal(result.role, 'member')
  assert.equal(result.reason, 'private-open')
})

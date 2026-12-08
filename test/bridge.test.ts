import test from 'node:test'
import assert from 'node:assert/strict'
import { Bridge } from '../src/bridge.js'
import { Security } from '../src/security.js'
import { normalizeConfig } from '../src/config.js'
import type {
  AdapterCapabilities,
  AdapterStatus,
  ApprovalOutcome,
  AskUserQuestionAnswer,
  ChannelAdapter,
  ChannelName,
  DshContext,
  InboundMessage,
  OutboundPeer,
  PeerRecord,
  PromptRequest,
  SessionCreationTarget,
} from '../src/types.js'
import type { Store } from '../src/store.js'

const tick = (ms = 10): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

class FakeAdapter implements ChannelAdapter {
  readonly capabilities: AdapterCapabilities = { maxChars: 100, sendIntervalMs: 0, groups: true, images: true }
  handler: ((message: InboundMessage) => void | Promise<void>) | undefined
  readonly sent: string[] = []
  readonly peersSent: OutboundPeer[] = []

  constructor(readonly channel: ChannelName) {}

  onMessage(handler: (message: InboundMessage) => void | Promise<void>): void {
    this.handler = handler
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {}
  async sendText(peer: OutboundPeer, text: string): Promise<void> {
    this.peersSent.push(peer)
    this.sent.push(text)
  }
  async sendTyping(): Promise<void> {}
  status(): AdapterStatus {
    return { connected: true }
  }
}

interface Harness {
  bridge: Bridge
  adapter: FakeAdapter
  adapters: Map<ChannelName, FakeAdapter>
  sent: string[]
  sentBy: (channel: ChannelName) => string[]
  prompts: PromptRequest[]
  createdRequests: SessionCreationTarget[]
  peers: Record<string, PeerRecord>
  peersSent: OutboundPeer[]
  listeners: (type: string) => Array<(...args: any[]) => any>
  listenerOptions: (type: string) => Array<{ prepend?: boolean; global?: boolean }>
  emit: (type: string, ...args: any[]) => void
}

function createHarness({
  channel = 'weixin',
  channels,
  config: overrides = {},
  resolveSessionTarget,
  resolveSessionTitle,
}: {
  channel?: ChannelName
  channels?: ChannelName[]
  config?: Record<string, unknown>
  resolveSessionTarget?: () => Promise<SessionCreationTarget | undefined>
  resolveSessionTitle?: (session: { id: string }) => string | undefined
} = {}): Harness {
  const listeners = new Map<string, Array<(...args: any[]) => any>>()
  const listenerOptions = new Map<string, Array<{ prepend?: boolean; global?: boolean }>>()
  const prompts: PromptRequest[] = []
  const createdRequests: SessionCreationTarget[] = []
  let created = 0

  const ctx = {
    logger: { info() {} },
    on(type: string, listener: (...args: any[]) => any, options?: { prepend?: boolean; global?: boolean }) {
      const list = listeners.get(type) ?? []
      list.push(listener)
      listeners.set(type, list)
      const optionsList = listenerOptions.get(type) ?? []
      optionsList.push(options ?? {})
      listenerOptions.set(type, optionsList)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
    sessionController: {
      async create(request: SessionCreationTarget) {
        createdRequests.push(request)
        created += 1
        return { sessionId: `session-${created}` }
      },
      async resolveAgent(id: string) {
        return { agent: { session: { id } } }
      },
      async prompt(request: PromptRequest) {
        prompts.push(request)
        return { accepted: true as const }
      },
      cancel() {},
    },
  } as DshContext

  const securityState = { owners: {}, privateAllow: {}, groupAllow: {}, pairings: {} }
  const peers: Record<string, PeerRecord> = {}
  const seen = new Set<string>()
  const store = {
    peer: (key: string) => peers[key],
    setPeer(key: string, value: Partial<PeerRecord>) {
      peers[key] = { ...(peers[key] ?? { sessionId: '' }), ...value }
    },
    removePeer(key: string) { delete peers[key] },
    peerEntries: () => Object.entries(peers).map(([key, record]) => ({ key, record: { ...record } })),
    security: () => securityState,
    flush() {},
    markSeen(id: string) {
      if (seen.has(id)) return false
      seen.add(id)
      return true
    },
    close() {},
    bot() { return undefined },
    setBot() {},
  } as unknown as Store

  const config = normalizeConfig({ replyTimeoutMs: 5000, ...overrides })
  const bridge = new Bridge({
    ctx,
    config,
    store,
    security: new Security(config, store, () => {}),
    log: () => {},
    ...(resolveSessionTarget === undefined ? {} : { resolveSessionTarget }),
    ...(resolveSessionTitle === undefined ? {} : { resolveSessionTitle }),
  })
  const adapter = new FakeAdapter(channel)
  const adapters = new Map<ChannelName, FakeAdapter>()
  for (const name of channels ?? [channel]) adapters.set(name, name === channel ? adapter : new FakeAdapter(name))
  if (!adapters.has(channel)) adapters.set(channel, adapter)
  bridge.start([...adapters.values()])

  return {
    bridge,
    adapter,
    adapters,
    sent: adapter.sent,
    sentBy: name => adapters.get(name)?.sent ?? [],
    prompts,
    createdRequests,
    peers,
    peersSent: adapter.peersSent,
    listeners: type => listeners.get(type) ?? [],
    listenerOptions: type => listenerOptions.get(type) ?? [],
    emit: (type, ...args) => {
      for (const listener of listeners.get(type) ?? []) listener(...args)
    },
  }
}

function inbound(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'weixin',
    account: 'bot',
    messageId: 'm1',
    peer: { kind: 'private', id: 'u1' },
    userId: 'u1',
    userName: '测试用户',
    text: '你好',
    images: [],
    mentionSelf: true,
    ...overrides,
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('等待条件超时')
    await tick(10)
  }
}

test('一轮完整流程：收到消息 → 投递 prompt → 收集回复 → 发送', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  await harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)

  const request = harness.prompts[0]
  assert.equal(request.sessionId, 'session-1')
  assert.deepEqual(request.content, [{ type: 'text', text: '你好' }])

  const session = { id: 'session-1' }
  harness.emit('session/event', session, { type: 'user/message', data: { source: { rpcId: request.requestId } } })
  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, {
    type: 'assistant/message',
    data: { turn: 1, message: { content: [{ type: 'text', text: '**你好**，我是助手' }] } },
  })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })
  await waitFor(() => harness.sent.length === 1)

  assert.deepEqual(harness.sent, ['你好，我是助手'])
})

test('平台消息重放只处理一次', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  void harness.adapter.handler?.(inbound())
  void harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length >= 1)
  await tick(30)
  assert.equal(harness.prompts.length, 1)
})

test('陌生人私聊得到配对码且不会被投递给 Agent', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: [] }, bootstrapOwner: false } } })
  void harness.adapter.handler?.(inbound({ userId: 'stranger', messageId: 'm9' }))
  await waitFor(() => harness.sent.length === 1)

  assert.equal(harness.prompts.length, 0)
  assert.match(harness.sent[0], /配对码：\d{6}/)

  const code = /配对码：(\d{6})/.exec(harness.sent[0])?.[1]
  assert.ok(code)
  assert.equal(harness.bridge['security'].approve(code).ok, true)
  void harness.adapter.handler?.(inbound({ userId: 'stranger', messageId: 'm10' }))
  await waitFor(() => harness.prompts.length === 1)
})

test('QQ 群聊消息进入会话（官方群消息只在被 @ 时到达）', async () => {
  const harness = createHarness({
    channel: 'qq',
    config: { security: { owners: { qq: [] }, groupAllow: { qq: ['g1'] } } },
  })
  void harness.adapter.handler?.(inbound({
    channel: 'qq',
    messageId: 'g2',
    peer: { kind: 'group', id: 'g1' },
    userId: '20001',
    mentionSelf: true,
  }))
  await waitFor(() => harness.prompts.length === 1)
})

test('stop 之后旧实例不再处理消息', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  await harness.bridge.stop()
  await harness.adapter.handler?.(inbound({ messageId: 'after-stop' }))
  await tick(30)
  assert.equal(harness.prompts.length, 0)
})

test('审批请求转发到聊天，回复「允许」后返回 allowed-once', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  void harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)

  const approval = { agent: { id: 'session-1' }, toolName: 'bash', reason: '需要执行命令' }
  const listener = harness.listeners('approval/request')[0]
  assert.ok(listener)
  const outcome = listener(approval, () => Promise.resolve('unavailable')) as Promise<ApprovalOutcome>

  await waitFor(() => harness.sent.some(text => text.includes('需要你的批准')))
  void harness.adapter.handler?.(inbound({ messageId: 'm-answer', text: '允许' }))
  assert.equal(await outcome, 'allowed-once')
})

test('审批/提问 answerer 注册在桌面转发之前（prepend + global）', () => {
  const harness = createHarness()
  const approval = harness.listenerOptions('approval/request')[0]
  const question = harness.listenerOptions('user-questions/request')[0]
  assert.equal(approval?.prepend, true)
  assert.equal(approval?.global, true)
  assert.equal(question?.prepend, true)
  assert.equal(question?.global, true)
})

test('审批回复容忍「批准。」这类说法', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  void harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)

  const listener = harness.listeners('approval/request')[0]
  assert.ok(listener)
  const outcome = listener(
    { agent: { id: 'session-1' }, toolName: 'write', reason: '写工作区外的文件' },
    () => Promise.resolve('unavailable'),
  ) as Promise<ApprovalOutcome>

  await waitFor(() => harness.sent.some(text => text.includes('需要你的批准')))
  void harness.adapter.handler?.(inbound({ messageId: 'm-answer2', text: '批准。' }))
  assert.equal(await outcome, 'allowed-once')
})

test('审批期间无关消息不会误判为拒绝', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  void harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)

  const listener = harness.listeners('approval/request')[0]
  assert.ok(listener)
  const outcome = listener(
    { agent: { id: 'session-1' }, toolName: 'bash', reason: '需要执行命令' },
    () => Promise.resolve('unavailable'),
  ) as Promise<ApprovalOutcome>

  await waitFor(() => harness.sent.some(text => text.includes('需要你的批准')))
  void harness.adapter.handler?.(inbound({ messageId: 'm-chat', text: '在吗' }))
  await waitFor(() => harness.sent.some(text => text.includes('审批还在等你')))

  void harness.adapter.handler?.(inbound({ messageId: 'm-yes', text: '允许' }))
  assert.equal(await outcome, 'allowed-once')
})

test('入站消息把 peer 身份与 context_token 持久化', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  await harness.adapter.handler?.(inbound({ contextToken: 'ctx-1' }))
  await waitFor(() => harness.prompts.length === 1)

  const record = harness.peers['weixin:bot:dm']
  assert.equal(record?.contextToken, 'ctx-1')
  assert.equal(record?.userId, 'u1')
  assert.equal(record?.peerKind, 'private')
  assert.equal(record?.peerId, 'u1')
})

test('主动推送使用持久化的 context_token 发送，并按上限分片', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  await harness.adapter.handler?.(inbound({ contextToken: 'ctx-1' }))
  await waitFor(() => harness.prompts.length === 1)

  const result = await harness.bridge.push({ channel: 'weixin', text: '任务进度：50%' })
  assert.deepEqual(result, { channel: 'weixin', peer: 'u1', chunks: 1 })
  assert.deepEqual(harness.sent, ['任务进度：50%'])
  assert.equal(harness.peersSent[0]?.contextToken, 'ctx-1')
  assert.equal(harness.peersSent[0]?.id, 'u1')
})

test('微信没有 context_token 时拒绝主动推送', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  await harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)
  await assert.rejects(harness.bridge.push({ channel: 'weixin', text: 'x' }), /context_token/)
})

test('主动推送不会发给未授权的陌生人', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] }, bootstrapOwner: false } } })
  await harness.adapter.handler?.(inbound({ userId: 'stranger', peer: { kind: 'private', id: 'stranger' }, messageId: 'm-stranger' }))
  await waitFor(() => harness.sent.some(text => text.includes('配对码')))
  await assert.rejects(harness.bridge.push({ channel: 'weixin', text: 'x' }), /已授权/)
})

test('结构化提问转发到聊天，回复序号后返回答案', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  void harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)

  const listener = harness.listeners('user-questions/request')[0]
  assert.ok(listener)
  const request = {
    agent: { id: 'session-1' },
    questions: [{ id: 'q1', question: '去哪个城市？', options: [{ label: '武汉' }, { label: '郑州' }] }],
  }
  const answer = listener(request, () => Promise.resolve({ answers: [] })) as Promise<AskUserQuestionAnswer>

  await waitFor(() => harness.sent.some(text => text.includes('去哪个城市')))
  void harness.adapter.handler?.(inbound({ messageId: 'm-question', text: '1' }))
  const resolved = await answer
  assert.equal(resolved.answers[0]?.selected[0], '武汉')
})

test('自动通知：本机会话的进度与完成会推到已授权 peer', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-local' }

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'tool/call', data: { name: 'bash', arguments: '{"command":"npm test"}' } })
  harness.emit('session/event', session, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '结果：\n| 项 | 结果 |\n|---|---|\n| 井头 | 15 口井 |' }] } } })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })

  await waitFor(() => harness.sent.some(text => text.includes('已完成')))
  assert.ok(harness.sent.some(text => text.includes('工区：') && text.includes('会话：未命名会话（') && text.includes('▶ 正在执行命令：npm test')))
  assert.ok(harness.sent.some(text => text.includes('已完成') && text.includes('项：井头；结果：15 口井')))
  assert.ok(harness.sent.every(text => !text.includes('|---')))
})

test('自动通知：完成消息逐步列出每一步的命令与效果', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-local' }

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'bash', arguments: '{"command":"npm test"}' } })
  harness.emit('session/event', session, {
    type: 'tool/result',
    data: { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: '58 项通过' }], isError: false } },
  })
  harness.emit('session/event', session, { type: 'tool/call', data: { turn: 1, step: 2, callId: 'call-2', name: 'read', arguments: '{"path":"README.md"}' } })
  harness.emit('session/event', session, {
    type: 'tool/result',
    data: { turn: 1, step: 2, message: { role: 'tool', toolCallId: 'call-2', content: [{ type: 'text', text: 'a\nb' }], isError: false } },
  })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })

  await waitFor(() => {
    const all = harness.sent.join('\n')
    return all.includes('#1 ✓ 执行命令：npm test → 58 项通过') && all.includes('#2 ✓ 读取文件：README.md → 2 行')
  })
})

test('自动通知：会话标题早于 turn/start 到达时也会带上', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-titled' }

  harness.emit('session/event', session, { type: 'session/title', data: { title: '导入井头数据' } })
  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'bash', arguments: '{"command":"npm test"}' } })

  await waitFor(() => harness.sent.some(text => text.includes('会话：导入井头数据（')))
})

test('自动通知：插件加载前已有的会话标题通过 sessionTitle 服务补齐', async () => {
  const harness = createHarness({
    config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } },
    resolveSessionTitle: () => '历史导入任务',
  })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-old' }

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'bash', arguments: '{"command":"npm test"}' } })

  await waitFor(() => harness.sent.some(text => text.includes('会话：历史导入任务（')))
})

test('自动通知：完成消息完整发送长回答（按渠道上限分片）', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-local' }
  const answer = '第'.repeat(250)

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '前半段。' }] } } })
  harness.emit('session/event', session, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: answer }] } } })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })

  await waitFor(() => {
    const all = harness.sent.join('')
    return all.includes('前半段。') && all.includes(answer)
  })
})

test('自动通知：工具结果会带出命令效果', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-local' }

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'bash', arguments: '{"command":"npm test"}' } })
  harness.emit('session/event', session, {
    type: 'tool/result',
    data: {
      turn: 1,
      step: 1,
      message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: '58 项通过' }], isError: false },
    },
  })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })

  await waitFor(() => harness.sent.some(text => text.includes('#1 ✓ 执行命令：npm test → 58 项通过')))
})

test('自动通知：子代理按批次报开始/全部完成，父会话进度带运行中数量', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const parent = { id: 'session-parent' }
  const child1 = { id: 'session-child-1', header: { origin: 'subagent' as const, parentSession: 'session-parent' } }
  const child2 = { id: 'session-child-2', header: { origin: 'subagent' as const, parentSession: 'session-parent' } }

  harness.emit('session/event', parent, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', child1, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', child1, { type: 'subagent/descriptor', data: { label: '调研通知设计' } })
  await waitFor(() => harness.sent.some(text => text.includes('子代理开始') && text.includes('调研通知设计')))

  harness.emit('session/event', child2, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', child2, { type: 'subagent/descriptor', data: { label: '整理文档' } })
  await tick(40)
  assert.equal(harness.sent.filter(text => text.includes('子代理开始')).length, 1)

  harness.emit('session/event', parent, { type: 'tool/call', data: { name: 'bash' } })
  await waitFor(() => harness.sent.some(text => text.includes('子代理 2 个运行中')))

  harness.emit('session/event', child1, { type: 'turn/end', data: { turn: 1 } })
  await tick(40)
  assert.equal(harness.sent.filter(text => text.includes('子代理全部完成')).length, 0)

  harness.emit('session/event', child2, { type: 'turn/end', data: { turn: 1 } })
  await waitFor(() => harness.sent.some(text => text.includes('子代理全部完成（累计 2 个）')))

  harness.emit('session/event', parent, { type: 'turn/end', data: { turn: 1 } })
  await waitFor(() => harness.sent.some(text => text.includes('已完成') && text.includes('含 2 个子代理')))
})

test('自动通知可同时推到 weixin 与 qq', async () => {
  const harness = createHarness({
    channels: ['weixin', 'qq'],
    config: {
      security: { owners: { weixin: ['u1'], qq: ['q1'] } },
      notify: { enabled: true, channels: ['weixin', 'qq'] },
    },
  })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-wx', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  harness.peers['qq:1905317800:dm'] = { sessionId: 'session-qq', peerKind: 'private', peerId: 'q1', userId: 'q1' }
  const session = { id: 'session-local' }

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })
  await waitFor(() => harness.sentBy('weixin').some(text => text.includes('已完成'))
    && harness.sentBy('qq').some(text => text.includes('已完成')))
})

test('notify.subagents 关闭时子代理不推送', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } }, notify: { enabled: true, subagents: false } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const child = { id: 'session-sub', header: { origin: 'subagent' as const, parentSession: 'session-parent' } }

  harness.emit('session/event', child, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', child, { type: 'subagent/descriptor', data: { label: '不推' } })
  harness.emit('session/event', child, { type: 'turn/end', data: { turn: 1 } })
  await tick(60)
  assert.equal(harness.sent.length, 0)
})

test('自动通知默认关闭', async () => {
  const harness = createHarness({ config: { security: { owners: { weixin: ['u1'] } } } })
  harness.peers['weixin:bot:dm'] = { sessionId: 'session-chat', contextToken: 'ctx-1', peerKind: 'private', peerId: 'u1', userId: 'u1' }
  const session = { id: 'session-local' }

  harness.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  harness.emit('session/event', session, { type: 'tool/call', data: { name: 'bash' } })
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1 } })
  await tick(60)
  assert.equal(harness.sent.length, 0)
})

test('新建会话使用 workspaceId 让 DSH 自动挂接工作区', async () => {
  const harness = createHarness({
    config: { security: { owners: { weixin: ['u1'] } } },
    resolveSessionTarget: async () => ({ workspaceId: 'w-link' }),
  })
  await harness.adapter.handler?.(inbound())
  await waitFor(() => harness.prompts.length === 1)
  assert.deepEqual(harness.createdRequests[0], { workspaceId: 'w-link' })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createLinkPushTool, registerLinkPushTool } from '../src/tool.js'
import type { ToolDefinitionLike } from '../src/tool.js'
import type { DshContext, PushRequest, PushResult } from '../src/types.js'

function definition(push: (request: PushRequest) => Promise<PushResult>): ToolDefinitionLike {
  return createLinkPushTool({ push })
}

test('link_push 声明渠道、peer、文本与回执结构', () => {
  const tool = definition(async () => ({ channel: 'weixin', peer: 'u1', chunks: 1 }))
  assert.equal(tool.name, 'link_push')
  const parameters = tool.parameters as {
    properties?: Record<string, { enum?: string[] }>
    required?: string[]
  }
  assert.deepEqual(parameters.properties?.channel?.enum, ['weixin', 'qq'])
  assert.deepEqual(parameters.required, ['channel', 'text'])
  const value = { ok: true, channel: 'weixin', peer: 'u1', chunks: 1 }
  assert.equal(tool.output.render(undefined, value)[0].text, '已推送 1 条到 weixin（u1）')
  assert.equal(tool.output.schema.additionalProperties, false)
})

test('link_push 把参数转成推送请求并返回回执', async () => {
  const calls: PushRequest[] = []
  const tool = definition(async request => {
    calls.push(request)
    return { channel: request.channel, peer: 'u1', chunks: 2 }
  })
  const value = await tool.execute({ channel: 'weixin', text: '进度 50%' }, {})
  assert.deepEqual(calls, [{ channel: 'weixin', text: '进度 50%' }])
  assert.deepEqual(value, { ok: true, channel: 'weixin', peer: 'u1', chunks: 2 })

  const withPeer = await tool.execute({ channel: 'qq', peer: 'openid', text: '完成' }, {})
  assert.deepEqual(calls[1], { channel: 'qq', peer: 'openid', text: '完成' })
  assert.deepEqual(withPeer, { ok: true, channel: 'qq', peer: 'u1', chunks: 2 })
})

test('link_push 拒绝非法参数', async () => {
  const tool = definition(async () => ({ channel: 'weixin', peer: 'u1', chunks: 1 }))
  await assert.rejects(tool.execute({ channel: 'telegram', text: 'x' }, {}), /channel/)
  await assert.rejects(tool.execute({ channel: 'weixin', text: '   ' }, {}), /text/)
})

test('registerLinkPushTool 通过 tools 服务注册并在卸载时释放', () => {
  const registered: ToolDefinitionLike[] = []
  const disposers: Array<() => void> = []
  let disposed = false
  const tools = {
    register(definition: ToolDefinitionLike) {
      registered.push(definition)
      const dispose = (): void => { disposed = true }
      disposers.push(dispose)
      return dispose
    },
  }
  const ctx = {
    get: (name: string) => name === 'tools' ? tools : undefined,
    effect: (callback: () => () => void) => {
      const dispose = callback()
      return dispose
    },
  } as unknown as DshContext

  registerLinkPushTool(ctx, async () => ({ channel: 'weixin', peer: 'u1', chunks: 1 }), () => {})
  assert.equal(registered[0]?.name, 'link_push')
  disposers[0]?.()
  assert.equal(disposed, true)
})

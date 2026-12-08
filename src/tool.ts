/**
 * 主动推送工具：让任意本地 DSH 会话把进度/提醒发到已连接的微信或 QQ。
 *
 * 与回合内回复不同，这里不依赖入站消息；但微信 iLink 必须带目标会话最近一次
 * 入站消息的 context_token（由 bridge 持久化），QQ 则按主动消息发送、受官方配额限制。
 */

import type { DshContext, PushRequest, PushResult } from './types.js'

/** 结构化的 ToolDefinition：不 import DSH 包，保持零运行时依赖。 */
export interface ToolResultLike {
  type: 'text'
  text: string
}

export interface ToolDefinitionLike {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: unknown) => ToolResultLike[]
  }
  execute: (args: unknown, exec: { signal?: AbortSignal }) => Promise<unknown>
}

export interface ToolsServiceLike {
  register(definition: ToolDefinitionLike): () => void
}

export interface LinkPushToolOptions {
  push: (request: PushRequest) => Promise<PushResult>
}

export function createLinkPushTool(options: LinkPushToolOptions): ToolDefinitionLike {
  return {
    name: 'link_push',
    description: '把一条任务进度或提醒主动推送到已连接的微信/QQ 对象。微信要求该对象先给机器人发过消息（需要 context_token）；QQ 按主动消息发送、受开放平台配额限制。只在确实需要主动通知时使用，内容会离开本机进入聊天。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        channel: { type: 'string', enum: ['weixin', 'qq'], description: '目标渠道：weixin 或 qq' },
        peer: { type: 'string', description: '可选：目标 userId / peerId 或唯一前缀；省略时要求该渠道只有一个已记录对象' },
        text: { type: 'string', description: '要推送的文本；超过渠道上限会按分片发送' },
      },
      required: ['channel', 'text'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', description: '是否成功发送' },
          channel: { type: 'string' },
          peer: { type: 'string', description: '脱敏后的目标标识' },
          chunks: { type: 'number', description: '实际发送的分片数' },
        },
        required: ['ok', 'channel', 'peer', 'chunks'],
      },
      render: (_args, value) => {
        const result = value as { channel?: string; peer?: string; chunks?: number }
        return [{ type: 'text', text: `已推送 ${result.chunks ?? 0} 条到 ${result.channel ?? ''}（${result.peer ?? ''}）` }]
      },
    },
    async execute(args, _exec) {
      const input = (args ?? {}) as Record<string, unknown>
      const channel = input.channel
      if (channel !== 'weixin' && channel !== 'qq') throw new Error('channel 必须是 weixin 或 qq')
      const text = typeof input.text === 'string' ? input.text : ''
      if (text.trim() === '') throw new Error('text 不能为空')
      const peer = typeof input.peer === 'string' && input.peer.trim() !== '' ? input.peer.trim() : undefined
      const result = await options.push({
        channel,
        ...(peer === undefined ? {} : { peer }),
        text,
      })
      return { ok: true, channel: result.channel, peer: result.peer, chunks: result.chunks }
    },
  }
}

/** 在插件生命周期内注册 link_push；没有 tools 服务时只记日志。 */
export function registerLinkPushTool(
  ctx: DshContext,
  push: (request: PushRequest) => Promise<PushResult>,
  log: (message: string) => void,
): void {
  if (typeof ctx.get !== 'function') return
  let tools: ToolsServiceLike | undefined
  try {
    tools = ctx.get('tools') as ToolsServiceLike | undefined
  } catch {
    tools = undefined
  }
  if (tools === undefined || typeof tools.register !== 'function') {
    log('没有可用的 tools 服务，link_push 未注册')
    return
  }
  const service = tools
  const definition = createLinkPushTool({ push })
  const install = (): (() => void) => service.register(definition)
  if (typeof ctx.effect === 'function') ctx.effect(install)
  else install()
}

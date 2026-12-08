/**
 * 谁能指挥机器人：owner / member / none。
 *
 * 私聊默认 allowlist；群聊默认只服务白名单内的群，群内任何人都是 member，
 * owner 在群里仍是 owner。首次使用时渠道还没有管理员，第一个私聊者会被引导为
 * 管理员，否则没有人能批准配对码。
 */

import type { ChannelName, LinkConfig, InboundMessage, PeerRef, Role } from './types.js'
import type { Store } from './store.js'

type AllowKind = 'owners' | 'privateAllow' | 'groupAllow'

export interface RoleDecision {
  role: Role
  reason: string
}

export class Security {
  constructor(
    private readonly config: LinkConfig,
    private readonly store: Store,
    private readonly log: (message: string) => void,
  ) {}

  /** 合并配置与运行期学习到的白名单。 */
  allowList(kind: AllowKind, channel: ChannelName): string[] {
    const fromConfig = this.config.security[kind]?.[channel] ?? []
    const learned = this.store.security()[kind]?.[channel] ?? []
    return [...new Set([...fromConfig, ...learned])]
  }

  isOwner(channel: ChannelName, userId: string): boolean {
    return this.allowList('owners', channel).includes(String(userId))
  }

  /**
   * 首次使用引导：把渠道的第一个私聊者设为管理员。
   * @returns 本次调用是否完成了引导。
   */
  claimBootstrapOwner(message: InboundMessage): boolean {
    if (this.config.security.bootstrapOwner !== true) return false
    if (message.peer.kind !== 'private') return false
    if (this.allowList('owners', message.channel).length > 0) return false
    const security = this.store.security()
    security.owners[message.channel] = [...(security.owners[message.channel] ?? []), String(message.userId)]
    this.store.flush()
    this.log(`首次使用：已将 ${message.channel}/${message.userId} 设为管理员`)
    return true
  }

  groupAllowed(channel: ChannelName, groupId: string): boolean {
    if (this.config.security.groupMode === 'open') return true
    return this.allowList('groupAllow', channel).includes(String(groupId))
  }

  roleOf(message: InboundMessage): RoleDecision {
    return this.roleFor(message.channel, message.peer, String(message.userId))
  }

  /** 与 roleOf 相同，但不依赖入站消息；供主动推送等 Host 侧判断使用。 */
  roleFor(channel: ChannelName, peer: PeerRef, userId: string): RoleDecision {
    if (this.isOwner(channel, userId)) return { role: 'owner', reason: 'owner' }

    if (peer.kind === 'group') {
      if (!this.groupAllowed(channel, peer.id)) return { role: 'none', reason: 'group-not-allowed' }
      return { role: 'member', reason: 'group-member' }
    }

    if (this.config.security.privateMode === 'disabled') return { role: 'none', reason: 'private-disabled' }
    if (this.allowList('privateAllow', channel).includes(String(userId))) {
      return { role: 'member', reason: 'allowlisted' }
    }
    if (this.config.security.privateMode === 'open') return { role: 'member', reason: 'private-open' }
    return { role: 'none', reason: 'private-not-allowlisted' }
  }

  /**
   * 为陌生人生成配对码；同一用户复用未过期的码。
   */
  startPairing(message: InboundMessage, { ttlMs = 10 * 60_000, maxPending = 20 } = {}): { code: string; expiresAt: number } | undefined {
    if (!this.config.security.pairing) return undefined
    const security = this.store.security()
    const now = Date.now()
    for (const [code, record] of Object.entries(security.pairings)) {
      if (record.expiresAt <= now) delete security.pairings[code]
      else if (record.channel === message.channel && record.userId === String(message.userId)) {
        return { code, expiresAt: record.expiresAt }
      }
    }
    if (Object.keys(security.pairings).length >= maxPending) return undefined
    const code = String(Math.floor(100000 + Math.random() * 900000))
    const expiresAt = now + ttlMs
    security.pairings[code] = {
      channel: message.channel,
      userId: String(message.userId),
      peerId: String(message.peer.id),
      kind: message.peer.kind,
      name: message.userName,
      expiresAt,
    }
    this.store.flush()
    return { code, expiresAt }
  }

  /**
   * 管理员批准一个配对码。
   */
  approve(code: string): { ok: true; record: { channel: ChannelName; userId: string } } | { ok: false; reason: string } {
    const security = this.store.security()
    const key = String(code).trim()
    const record = security.pairings[key]
    if (record === undefined) return { ok: false, reason: 'not-found' }
    if (record.expiresAt <= Date.now()) {
      delete security.pairings[key]
      this.store.flush()
      return { ok: false, reason: 'expired' }
    }
    const list = security.privateAllow[record.channel] ?? (security.privateAllow[record.channel] = [])
    if (!list.includes(record.userId)) list.push(record.userId)
    delete security.pairings[key]
    this.store.flush()
    this.log(`配对通过：${record.channel}/${record.userId}`)
    return { ok: true, record: { channel: record.channel, userId: record.userId } }
  }

  /** 供 /status 展示的角色判定。 */
  describe(message: InboundMessage): string {
    const { role, reason } = this.roleOf(message)
    return `${role}(${reason})`
  }
}

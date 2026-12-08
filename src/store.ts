/**
 * 持久化 peer→Session 映射、扫码得到的凭据与学习到的白名单。
 *
 * 用独立 JSON 状态文件而不是 DSH storageDomain：后者需要 schemastery/zod 依赖，
 * 而本插件刻意保持零运行时依赖；状态目录与 profile 配置分离。
 */

import fs from 'node:fs'
import path from 'node:path'
import type { BotRecord, ChannelName, NotifySettings, PeerRecord, SecurityState, StoreState } from './types.js'

const STATE_VERSION = 1

function emptySecurity(): SecurityState {
  return { owners: {}, privateAllow: {}, groupAllow: {}, pairings: {} }
}

function emptyState(): StoreState {
  return { version: STATE_VERSION, peers: {}, bots: {}, security: emptySecurity() }
}

export class Store {
  private state: StoreState = emptyState()
  private readonly seen = new Map<string, number>()
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly file: string,
    private readonly log: (message: string) => void,
  ) {
    this.load()
  }

  private load(): void {
    try {
      const text = fs.readFileSync(this.file, 'utf8')
      const parsed = JSON.parse(text) as Partial<StoreState> | null
      if (parsed !== null && typeof parsed === 'object' && typeof parsed.peers === 'object') {
        this.state = {
          version: STATE_VERSION,
          peers: parsed.peers ?? {},
          bots: parsed.bots ?? {},
          security: { ...emptySecurity(), ...(parsed.security ?? {}) },
          ...(parsed.notify !== undefined && parsed.notify !== null && typeof parsed.notify === 'object'
            ? { notify: parsed.notify }
            : {}),
        }
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') this.log(`状态文件读取失败，使用空状态：${(error as Error).message}`)
    }
  }

  peer(key: string): PeerRecord | undefined {
    return this.state.peers[key]
  }

  setPeer(key: string, patch: Partial<PeerRecord>): PeerRecord {
    const record: PeerRecord = { ...(this.state.peers[key] ?? { sessionId: '' }), ...patch }
    this.state.peers[key] = record
    this.scheduleSave()
    return record
  }

  removePeer(key: string): void {
    if (this.state.peers[key] === undefined) return
    delete this.state.peers[key]
    this.scheduleSave()
  }

  bot(name: string): BotRecord | undefined {
    return this.state.bots[name]
  }

  /** 已建立的 peer 会话数量，供状态面板展示。 */
  peerCount(): number {
    return Object.keys(this.state.peers).length
  }

  /** 已映射的会话 id，启动时用于把旧会话补挂到工作区。 */
  peerSessionIds(): string[] {
    const ids = Object.values(this.state.peers).map(peer => peer.sessionId)
    return [...new Set(ids.filter(id => typeof id === 'string' && id !== ''))]
  }

  /** 全部 peer 记录（副本），供主动推送定位目标。 */
  peerEntries(): Array<{ key: string; record: PeerRecord }> {
    return Object.entries(this.state.peers).map(([key, record]) => ({ key, record: { ...record } }))
  }

  /**
   * 从磁盘重新读取某个 bot 记录。
   * 扫码可能由另一个插件实例完成；本实例的启动快照里没有新 token，
   * 只在登录循环里用它探测，不覆盖内存中的其它状态。
   */
  refreshBot(name: string): BotRecord | undefined {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StoreState> | null
      return parsed?.bots?.[name]
    } catch {
      return undefined
    }
  }

  setBot(name: string, patch: BotRecord): BotRecord {
    this.state.bots[name] = { ...(this.state.bots[name] ?? {}), ...patch }
    this.flush()
    return this.state.bots[name]
  }

  notifySettings(): NotifySettings | undefined {
    return this.state.notify
  }

  /** 只覆盖显式传入的字段，未保存的项继续用配置缺省值。 */
  setNotifySettings(patch: NotifySettings): NotifySettings {
    this.state.notify = { ...(this.state.notify ?? {}), ...patch }
    this.flush()
    return this.state.notify
  }

  security(): SecurityState {
    return this.state.security
  }

  updateSecurity(mutator: (security: SecurityState) => void): SecurityState {
    mutator(this.state.security)
    this.flush()
    return this.state.security
  }

  /** 平台消息去重：窗口内重复返回 false。只存在内存，重启后接受重复。 */
  markSeen(id: string): boolean {
    const now = Date.now()
    if (this.seen.size > 5000) {
      for (const [key, time] of this.seen) {
        if (now - time > 10 * 60_000) this.seen.delete(key)
      }
    }
    const previous = this.seen.get(id)
    if (previous !== undefined && now - previous < 10 * 60_000) return false
    this.seen.set(id, now)
    return true
  }

  scheduleSave(): void {
    if (this.saveTimer !== undefined) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      try {
        this.flush()
      } catch (error) {
        this.log(`状态文件写入失败：${(error as Error).message}`)
      }
    }, 300)
  }

  flush(): void {
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer)
      this.saveTimer = undefined
    }
    const dir = path.dirname(this.file)
    fs.mkdirSync(dir, { recursive: true })
    const temporary = path.join(dir, `.${path.basename(this.file)}.${process.pid}.tmp`)
    fs.writeFileSync(temporary, JSON.stringify(this.state, null, 2), 'utf8')
    fs.renameSync(temporary, this.file)
  }

  close(): void {
    try {
      this.flush()
    } catch (error) {
      this.log(`关闭时状态写入失败：${(error as Error).message}`)
    }
  }
}

export type { ChannelName }

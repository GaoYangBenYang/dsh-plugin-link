/**
 * 自动把插件新建的会话归入一个专用 Workspace（默认 <DSH_HOME>/link，标题 Link）。
 *
 * 侧边栏分组由会话的 Workspace 归属决定：DSH 的 `sessionController.create({ workspaceId })`
 * 会把会话 cwd 设为工区路径并调用 `attachSession`，所以只要先解析出工区 id，新会话就会
 * 出现在 Link 分组里。聊天 Agent 只在这个专用目录里读写，不进入插件仓库；已有会话的
 * header cwd 不可改，无法迁移。
 */

import fs from 'node:fs'
import type { SessionCreationTarget } from './types.js'

export interface WorkspaceEntityLike {
  readonly id: string
  readonly path: string
  readonly title: string
  /** 把已有会话补挂到工区；cwd 不匹配时由 DSH 拒绝。 */
  attachSession?(sessionId: string): Promise<void>
}

export interface WorkspaceRegistryLike {
  create(path: string, title?: string): Promise<WorkspaceEntityLike>
  /** 只查不建；目录不存在时会 reject。 */
  resolveByPath?(path: string): Promise<WorkspaceEntityLike | undefined>
}

export interface LinkWorkspaceOptions {
  /** 显式 cwd；非空时优先，自动模式不再建区。 */
  cwd: string
  /** autoWorkspace 配置。 */
  enabled: boolean
  /** 自动工区目录的绝对路径。 */
  directory: string
  title: string
  /** 延迟取服务：插件加载时 workspaceRegistry 可能还没挂载。 */
  registry: () => WorkspaceRegistryLike | undefined
  log: (message: string) => void
}

export class LinkWorkspace {
  private ready: Promise<WorkspaceEntityLike | undefined> | undefined
  private warned = false
  private announced = false

  constructor(private readonly options: LinkWorkspaceOptions) {}

  /** 返回新会话的创建目标（工区或 cwd）；undefined 表示跟随 DSH 默认目录。 */
  async resolveTarget(): Promise<SessionCreationTarget | undefined> {
    if (this.options.cwd !== '') {
      // 显式 cwd 如果本身是已注册工区，也走 workspaceId，让 DSH 自动挂接会话。
      const registered = await this.registeredFor(this.options.cwd)
      return registered === undefined ? { cwd: this.options.cwd } : { workspaceId: registered.id }
    }
    if (!this.options.enabled) return undefined

    const workspace = await this.ensureWorkspace()
    return workspace === undefined ? undefined : { workspaceId: workspace.id }
  }

  private async registeredFor(directory: string): Promise<WorkspaceEntityLike | undefined> {
    const registry = this.options.registry()
    if (registry?.resolveByPath === undefined) return undefined
    try {
      return await registry.resolveByPath(directory)
    } catch {
      // 目录不存在或未注册：退回普通 cwd。
      return undefined
    }
  }

  /**
   * 把已存在的会话补挂到工区（例如升级前建立的 peer 会话）。
   * cwd 不匹配的旧会话会被 DSH 拒绝，这里按预期忽略。
   */
  async attachExisting(sessionIds: readonly string[]): Promise<void> {
    if (sessionIds.length === 0) return
    const workspace = this.options.cwd !== ''
      ? await this.registeredFor(this.options.cwd)
      : this.options.enabled ? await this.ensureWorkspace() : undefined
    if (workspace?.attachSession === undefined) return
    for (const sessionId of sessionIds) {
      if (sessionId === '') continue
      try {
        await workspace.attachSession(sessionId)
      } catch {
        // 目录不匹配或会话不存在：留给用户 /new。
      }
    }
  }

  private async ensureWorkspace(): Promise<WorkspaceEntityLike | undefined> {
    const registry = this.options.registry()
    if (registry === undefined) {
      if (!this.warned) {
        this.warned = true
        this.options.log('没有可用的 workspaceRegistry，插件会话将使用 DSH 默认目录')
      }
      return undefined
    }

    // 目录可能在运行期间被删除；每次建会话前补建，失败就退回默认目录，
    // 不让一次文件系统错误把消息卡住。
    try {
      fs.mkdirSync(this.options.directory, { recursive: true })
    } catch (error) {
      this.options.log(`无法创建 Link 工作区目录（${errorCode(error)}）`)
      return undefined
    }

    if (this.ready === undefined) {
      this.ready = registry.create(this.options.directory, this.options.title)
        .then(workspace => {
          if (!this.announced) {
            this.announced = true
            this.options.log(`已准备 ${this.options.title} 工作区，新会话将归入该分组`)
          }
          return workspace
        })
        .catch((error: unknown) => {
          // 失败后清掉缓存，下一条消息再试。
          this.ready = undefined
          this.options.log(`Link 工作区创建失败（${errorCode(error)}）`)
          return undefined
        })
    }
    return this.ready
  }
}

/** 只取错误码，避免把绝对路径带进日志。 */
function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (typeof code === 'string' && code !== '') return code
  const name = (error as Error | undefined)?.name
  return typeof name === 'string' && name !== '' ? name : 'unknown'
}

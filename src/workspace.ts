/**
 * 自动把插件新建的会话归入一个专用 Workspace（默认 <DSH_HOME>/link，标题 Link）。
 *
 * 侧边栏分组由会话创建时记录的 header cwd 决定：只要建会话时把 cwd 指向已注册的
 * Link 目录，新的微信/QQ 会话就会出现在 Link 分组里，聊天 Agent 也仍然只在
 * 这个专用目录里读写，不需要进入插件仓库。已有会话的 header 不可改，无法迁移。
 */

import fs from 'node:fs'

export interface WorkspaceEntityLike {
  readonly id: string
  readonly path: string
  readonly title: string
}

export interface WorkspaceRegistryLike {
  create(path: string, title?: string): Promise<WorkspaceEntityLike>
}

export interface LinkWorkspaceOptions {
  /** 显式 cwd；非空时以它为准，不自动建区。 */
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
  private ready: Promise<string | undefined> | undefined
  private warned = false
  private announced = false

  constructor(private readonly options: LinkWorkspaceOptions) {}

  /** 返回新会话应使用的 cwd；undefined 表示跟随 DSH 默认目录。 */
  async resolve(): Promise<string | undefined> {
    if (this.options.cwd !== '') return this.options.cwd
    if (!this.options.enabled) return undefined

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
          return workspace.path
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

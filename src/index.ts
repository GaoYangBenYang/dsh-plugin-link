/**
 * dsh-plugin-claw：把微信与 QQ 官方机器人接入本地 DeepSeek Harness。
 *
 * 作为 Host 插件运行在 DSH 主进程里，只建立出站连接，不要求公网 IP。
 */

export { applyPlugin as apply } from './plugin.js'

export const name = 'dsh-plugin-claw'

/** 缺少这些服务时插件不应激活。 */
export const inject: string[] = ['sessionController']

/** 有则更好，但不阻塞激活。 */
export const optional: string[] = ['sessions']

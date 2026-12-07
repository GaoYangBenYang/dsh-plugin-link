# Claw 渠道桥

用微信或 QQ 与本地 DeepSeek Harness 对话。插件运行在 DSH Host 进程里，只建立出站连接：不需要公网 IP、域名、备案或入站端口。用 TypeScript 实现，运行时零第三方依赖。

## 能力

- 微信：腾讯 iLink / ClawBot 长轮询，手机扫码登录，仅私聊。
- QQ：开放平台官方 Bot（WebSocket 网关 + REST），支持私聊与群 @，需要 AppID/AppSecret。
- 会话隔离：每个聊天对象映射一个持久 DSH 会话，重启后自动恢复。
- 权限：私聊默认白名单；群聊默认只服务白名单内的群；陌生人可通过配对码申请；首次使用自动引导管理员。
- 审批与提问：DSH 的工具审批与 `ask_user_question` 可以转发到聊天里回答。
- 长回答自动分片，发送限流。

## 安装

1. 克隆后先 `npm install`（只装 TypeScript 与 `@types/node`）并 `npm run build` 生成 `dist/`；再在 DSH 中通过 **Plugins → Add plugin** 选择本目录，或让 agent 用 `plugin_manager` 安装。
2. 微信默认启用：首次启动会生成二维码 `<DSH_HOME>/dsh-plugin-claw/wechat-qr.svg`，用手机微信扫码确认；未扫码时二维码约每 4 分钟自动刷新。
3. QQ 需要在 q.qq.com 创建机器人，把 `qq.enabled` 设为 `true`，并填 `qq.appId` 与 `qq.clientSecret`（或在环境变量里给 `DSH_CLAW_QQ_CLIENT_SECRET`）。
4. 修改配置后重新加载插件行即可生效。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `cwd` | 空 | Agent 会话工作目录；空表示跟随 DSH 默认 |
| `stateDir` | 空 | 状态目录；空表示 `<DSH_HOME>/dsh-plugin-claw` |
| `maxChars` | `1800` | 单条消息默认上限，适配器可覆盖 |
| `perMinute` | `8` | 每个会话每分钟最多发送条数 |
| `queueLimit` | `5` | 每个会话排队消息上限 |
| `replyTimeoutMs` | `600000` | 一轮回复的最长等待 |
| `approvalTimeoutMs` | `120000` | 审批等待，超时按拒绝 |
| `questionTimeoutMs` | `300000` | 提问等待，超时退回其它 answerer |
| `progress` | `true` | 是否发送工具进度提示 |
| `weixin.enabled` | `true` | 是否启用微信 |
| `weixin.token` | 空 | iLink bot token；空则扫码或读环境变量 `DSH_CLAW_WEIXIN_TOKEN` |
| `weixin.baseUrl` | `https://ilinkai.weixin.qq.com` | 微信 API 入口 |
| `weixin.pollTimeoutSec` | `35` | 长轮询超时 |
| `weixin.sendIntervalMs` | `1200` | 微信分片间隔 |
| `qq.enabled` | `false` | 是否启用 QQ 官方 Bot |
| `qq.appId` | 空 | 开放平台机器人 AppID |
| `qq.clientSecret` | 空 | 开放平台 AppSecret；也可用 `DSH_CLAW_QQ_CLIENT_SECRET` |
| `qq.token` | 空 | 直接给 access token 时跳过换取流程；也可用 `DSH_CLAW_QQ_TOKEN` |
| `qq.sandbox` | `false` | 使用沙箱 REST 域名（沙箱域名以开放平台实际为准） |
| `qq.intents` | `33554432` | 事件订阅位，默认 `GROUP_AND_C2C_EVENT` |
| `qq.maxChars` | `1500` | QQ 单条消息上限 |
| `qq.sendIntervalMs` | `800` | QQ 分片间隔 |
| `qq.passiveReplyLimit` | `4` | 同一被动回复 `msg_id` 的条数上限（私聊官方上限 4） |
| `security.owners` | 空 | 各渠道管理员 ID 数组 |
| `security.bootstrapOwner` | `true` | 渠道还没有管理员时，把第一个私聊者设为管理员 |
| `security.privateMode` | `allowlist` | `allowlist` / `open` / `disabled` |
| `security.groupMode` | `allowlist` | `allowlist` / `open` |
| `security.privateAllow` | 空 | 私聊白名单 |
| `security.groupAllow` | 空 | 群白名单 |
| `security.pairing` | `true` | 是否允许陌生人生成配对码 |

配置写在 bundle 的 `cordis.patch.yml` 里；插件不会改动 profile 的其它文件。

## 安全

- 能私聊机器人的人就能让本机 Agent 读写文件、执行命令。默认白名单 + 配对码，不要随手改成 `open`。
- 首次使用时，渠道还没有管理员，**第一个私聊者会被设为管理员**，否则没人能批准配对码。不想这样就把 `security.bootstrapOwner` 设为 `false`，并提前在 `security.owners` 里填好自己的 ID。
- 陌生私聊收到配对码后，需要管理员在已授权会话发送 `/approve <码>` 才会放行。
- 群聊按「群 + 发送者」隔离；不提供群发。
- 日志不打印 token、AppSecret、二维码内容、消息正文与本机绝对路径。

## 验证状态

- 已通过：TypeScript strict 构建（`tsc -p tsconfig.json`）与 22 项单元测试（分片、权限与配对、引导管理员、假渠道回合、去重、审批转发、状态持久化、二维码生成）。
- 已通过：安装进 `desktop` profile 后插件行 `fiberPhase=active`；iLink `get_bot_qrcode` 真实返回并生成 SVG；未扫码时二维码过期后自动重新生成。
- 未验证：扫码后的真实微信收发往返；QQ 官方 Bot 的真实 Token 换取、WebSocket 握手与收发（需要 AppID/AppSecret）。

## 已知限制

- 微信 iLink 目前只有私聊；微信侧群聊能力标记为不可用。
- 微信扫码遇到 `need_verifycode`（要求配对数字）时当前版本会中止并等待重新扫码。
- QQ 官方 Bot 的被动回复窗口是 60 分钟 / 私聊 4 次、群 5 次；同一 `msg_id + msg_seq` 会被去重，超限后只能用主动消息（用户可关闭）。
- QQ 图片发送需要先上传换 `file_info`，当前只实现文本发送；入站图片已支持。
- 群内 `member` 目前与 owner 拥有同样的工具面，按角色的工具白名单尚未实现。
- 插件依赖 DSH 的 `sessionController`、`session/event`、`approval/request`、`user-questions/request`；DSH 升级后需要重新核对。

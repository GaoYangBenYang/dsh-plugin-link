# Link

用微信或 QQ 与本地 DeepSeek Harness 对话。插件运行在 DSH Host 进程里，只建立出站连接：不需要公网 IP、域名、备案或入站端口。用 TypeScript 实现，运行时零第三方依赖。

## 能力

- 微信：腾讯 iLink / ClawBot 长轮询，手机扫码登录，仅私聊。
- QQ：开放平台官方 Bot（WebSocket 网关 + REST），支持私聊与群 @，需要 AppID/AppSecret。
- 会话隔离：每个聊天对象映射一个持久 DSH 会话，重启后自动恢复。
- 会话分组：默认自动创建并复用 `<DSH_HOME>/link` 的 **Link** 工作区，插件新建的会话都归在该分组下；已有会话不会迁移（归属由创建时的目录决定）。
- 权限：私聊默认白名单；群聊默认只服务白名单内的群；陌生人可通过配对码申请；首次使用自动引导管理员。
- 审批与提问：DSH 的工具审批与 `ask_user_question` 可以转发到聊天里回答。
- 长回答自动分片，发送限流。
- 状态面板：侧边栏底部的 Link 入口，展示微信二维码与连接状态、QQ 配置情况、权限与规模。
- 主动推送：注册 Host 工具 `link_push`，本地任意会话都能把进度/提醒主动发到微信或 QQ，不依赖入站消息。
- 自动通知：本机任意非聊天来源、非子代理的 DSH 会话在工具执行和回合结束时，自动推进度与完成摘要到聊天。

## 主动推送

`link_push({ channel, peer?, text })` 由插件注册为 Host 工具，任何本地 DSH 会话（含定时任务）可调用：

```json
{ "channel": "weixin", "text": "构建完成，用时 3 分 20 秒" }
```

- 目标从 `state.json` 的 peer 记录中解析：记录里保存了 `userId` / `peerId` / `peerKind` 与微信 `contextToken`。省略 `peer` 时要求该渠道只有一个候选；多个候选会报错并列出脱敏标识。
- 微信：必须带目标会话最近一次入站消息的 `context_token`（否则直接拒绝）；token 有效期约 24 小时，但每个 token 只有约 10 条发送额度，额度耗尽或过期后 iLink 以 `ret -2` 拒绝，需要对方再发一条消息换新 token。iLink 私聊有低频限制。
- QQ：没有回复上下文时按主动消息发送，受开放平台主动消息配额限制；超出会失败。
- 发送复用 `maxChars` 分片与 `perMinute` 限流；只发已授权的私聊对象（owner / 白名单），不支持群发；`contextToken` 只落状态文件，不打印、不出现在状态响应里。

## 自动进度/完成通知

`notify` 开启后（代码默认关闭；本仓库 `cordis.patch.yml` 已设 `enabled: true, channels: [weixin, qq]`），Bridge 监听 `session/event`：

- `notify.channels` 可以同时填 `weixin`、`qq`：同一条通知会依次发到每个渠道，各渠道独立解析目标、独立计成功/失败；旧的单值 `channel` 仍兼容。
- 侧边栏 **Link 面板 → 通知页**提供统一设置表：总开关、渠道、工具进度、完成通知、子代理通知、进度间隔（5/10/15/30 秒、1/2/5/10 分钟）。保存走 `POST /api/dsh-plugin-link/notify/config`（回环 + 同源 JSON），写入 `<DSH_HOME>/dsh-plugin-link/state.json` 并立即生效；重启时由 `applyStoredNotify` 覆盖 patch 缺省值。

- 只处理**非聊天来源**会话（`sessionIndex` 里没有的）；聊天来源会话本来就会把进度和回复发回聊天，不再重复通知。
- 子代理（`session.header.origin === 'subagent'` / `delegationDepth > 0`）不逐个子代理推送：同一父会话的一批子代理只在第一个 `subagent/descriptor` 时推「🤖 子代理开始」，整批 `turn/end` 后推「✅ 子代理全部完成（累计 N 个）」；父会话进度带「子代理 N 个运行中」，完成摘要带「含 N 个子代理」。`notify.subagents` 可整体关闭。
- `turn/start` 建状态，`assistant/message` 记录回复摘要，`tool/call` 按 `minIntervalMs` 节流推进度；消息是多行的：`🗂 工区`（cwd 的工区名，Link 工区显示 `Link`）、`💬 会话名（短 id）`、每一步的 `#序号 ✓ / ✗ / ▶` 行，形如 `#1 ✓ 执行命令：npm test → 58 项通过`、`#2 ✓ 读取文件：README.md → 3 行`、`#3 ▶ 正在执行命令：git status`。文件路径只保留文件名，避免把本机绝对路径发进聊天；文件修改成功不转发英文结果原文。会话名优先取 `session/title`；插件加载前就已存在的标题通过 `ctx.get('sessionTitle').get(session)` 补齐，因此不会因为错过标题事件而一直显示「未命名会话」。
- `tool/result` 记录每一步的效果：命令输出首行/行数、读取行数、修改结果、失败原因；短命令攒到下一次通知或完成消息，长命令（≥`minIntervalMs`）或失败立即补一条，避免刷屏。完成步骤在发送后移除，运行中的步骤保留到下一次通知，因此每一步都会至少出现一次。
- `turn/end` 推「🗂 工区 / 💬 会话 / ✅ 已完成（用时 …）/ 剩余步骤（#序号、✓/✗/▶）/ 完整回复」；完整回复按渠道单条上限分片发送，不截断；Markdown 表格转成「列名：值；列名：值」的行，避免聊天里出现乱掉的 `|---|`。
- 发送复用 `link_push` 的 peer 解析、分片与限流；失败只记一次日志，并写入 `/status` 的 `notify.lastError`，`notify.sent` / `lastAt` 可用于确认是否发出。

## 安装

1. 克隆后先 `npm install`（只装 TypeScript 与 `@types/node`）并 `npm run build` 生成 `dist/`；再在 DSH 中通过 **Plugins → Add plugin** 选择本目录，或让 agent 用 `plugin_manager` 安装。
2. 微信默认启用：首次启动会生成二维码 `<DSH_HOME>/dsh-plugin-link/wechat-qr.svg`，用手机微信扫码确认；未扫码时二维码约每 4 分钟自动刷新。
3. QQ 需要在 q.qq.com 创建机器人，把 `qq.enabled` 设为 `true`，并填 `qq.appId` 与 `qq.clientSecret`（或在环境变量里给 `DSH_LINK_QQ_CLIENT_SECRET`；旧版 `DSH_CLAW_*` 仍兼容读取）。
4. 从旧版升级时，`<DSH_HOME>/dsh-plugin-claw` 会在首次启动时自动迁移为 `dsh-plugin-link`，登录态、会话映射与白名单保留；自定义 `stateDir` 不做迁移。
5. 修改配置后重新加载插件行即可生效。

## 状态面板

安装并重载后，侧边栏底部会出现一整行的 **Link** 入口（与 `deepseek-usage` 相同的独占行布局）：左侧 `Link`，右侧是微信与 QQ 的官方品牌图标加状态指示灯；后续新增渠道会继续在右侧排列并自动换行。悬停/读屏可看到两个渠道的当前状态。

点开后按渠道分页：

- **微信**页：连接状态、二维码预览（含已登录时的过期提示）、账号与最后消息；「重置二维码」会清除登录态并重新生成新码，需要重新扫码。
- **QQ**页：连接状态、AppID 与 AppSecret 输入框、「保存并连接」；保存后写入本地状态并热重启 QQ 适配器。
- 底部：管理员数、私聊/群聊模式、会话数与运行时长，以及版本与刷新。

面板数据来自 Host 的回环路由，不包含 token、AppSecret 或消息正文：

| 路由 | 方法 | 内容 |
|---|---|---|
| `/api/dsh-plugin-link/status` | GET | 渠道状态 JSON |
| `/api/dsh-plugin-link/wechat-qr.svg` | GET | 当前微信登录二维码 |
| `/api/dsh-plugin-link/weixin/reset` | POST | 清除微信登录态并重新扫码 |
| `/api/dsh-plugin-link/qq/config` | POST | 保存 QQ AppID/AppSecret 并重连 |

读接口只接受回环 GET；写接口只接受回环 JSON POST，并校验 `Origin` 与 `Host` 同源，响应均带 `no-store` 与 `nosniff`。面板注册在 `sidebar.footer.action` 槽位，不替换任何内置 UI。QQ 配置保存在 `<DSH_HOME>/dsh-plugin-link/state.json`，启动时覆盖 bundle patch 的默认值，因此不需要改 profile。

面板配色参考 `deepseek-usage`：浅色 `#F5F6F8 / #FFFFFF / #1F2329 / #4D6BFE`，深色自动切换；按钮无原生边框，悬停有柔和底色，键盘聚焦时显示品牌色焦点环而不是浏览器黑框。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `cwd` | 空 | Agent 会话工作目录；空表示跟随 DSH 默认 |
| `autoWorkspace` | `true` | 自动创建并复用 `<DSH_HOME>/link` 的 Link 工作区；`cwd` 非空时以 `cwd` 为准且不自动建区 |
| `stateDir` | 空 | 状态目录；空表示 `<DSH_HOME>/dsh-plugin-link`（旧版 `dsh-plugin-claw` 自动迁移） |
| `maxChars` | `1800` | 单条消息默认上限，适配器可覆盖 |
| `perMinute` | `8` | 每个会话每分钟最多发送条数 |
| `queueLimit` | `5` | 每个会话排队消息上限 |
| `replyTimeoutMs` | `600000` | 一轮回复的最长等待 |
| `approvalTimeoutMs` | `120000` | 审批等待，超时按拒绝 |
| `questionTimeoutMs` | `300000` | 提问等待，超时退回其它 answerer |
| `progress` | `true` | 是否发送工具进度提示 |
| `weixin.enabled` | `true` | 是否启用微信 |
| `weixin.token` | 空 | iLink bot token；空则扫码或读环境变量 `DSH_LINK_WEIXIN_TOKEN` |
| `weixin.baseUrl` | `https://ilinkai.weixin.qq.com` | 微信 API 入口 |
| `weixin.pollTimeoutSec` | `35` | 长轮询超时 |
| `weixin.sendIntervalMs` | `1200` | 微信分片间隔 |
| `qq.enabled` | `false` | 是否启用 QQ 官方 Bot |
| `qq.appId` | 空 | 开放平台机器人 AppID |
| `qq.clientSecret` | 空 | 开放平台 AppSecret；也可用 `DSH_LINK_QQ_CLIENT_SECRET` |
| `qq.token` | 空 | 直接给 access token 时跳过换取流程；也可用 `DSH_LINK_QQ_TOKEN` |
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
| `notify.enabled` | `false` | 自动进度/完成通知；本仓库 patch 里开着 |
| `notify.channels` | `[weixin]` | 通知渠道列表，可同时填 `weixin`、`qq`；旧 `channel` 单值兼容 |
| `notify.peer` | 空 | 目标 peer；空表示自动使用该渠道唯一的已授权私聊对象 |
| `notify.progress` | `true` | 是否推送工具进度 |
| `notify.completion` | `true` | 是否推送完成通知 |
| `notify.subagents` | `true` | 是否推送子代理开始/批次完成 |
| `notify.minIntervalMs` | `60000` | 同一会话两次进度通知的最小间隔；最小 5000，面板可选 5 / 10 / 15 / 30 秒等 |

配置写在 bundle 的 `cordis.patch.yml` 里；插件不会改动 profile 的其它文件。

## 安全

- 能私聊机器人的人就能让本机 Agent 读写文件、执行命令。默认白名单 + 配对码，不要随手改成 `open`。
- 首次使用时，渠道还没有管理员，**第一个私聊者会被设为管理员**，否则没人能批准配对码。不想这样就把 `security.bootstrapOwner` 设为 `false`，并提前在 `security.owners` 里填好自己的 ID。
- 陌生私聊收到配对码后，需要管理员在已授权会话发送 `/approve <码>` 才会放行。
- 群聊按「群 + 发送者」隔离；不提供群发。
- 日志不打印 token、AppSecret、二维码内容、消息正文与本机绝对路径。

## 验证状态

- 已通过：TypeScript strict 构建（Host + 浏览器半端）与 47 项单元测试（分片、权限与配对、引导管理员、假渠道回合、去重、审批转发、状态持久化、二维码生成、状态报告脱敏、运行时配置覆盖、Link 工作区解析与会话补挂、link_push 工具）。
- 已通过：安装进 `desktop` profile 后插件行 `fiberPhase=active`；iLink `get_bot_qrcode` 真实返回并生成 SVG；未扫码时二维码过期后自动重新生成。
- 已通过：`GET /status` 返回 200；`GET /wechat-qr.svg` 返回 SVG；`GET /weixin/reset` 返回 405、无 appId 的 `POST /qq/config` 返回 400、错误 Content-Type 返回 415；客户端在 `sidebar.footer.action` 槽位注册为 `dsh-plugin-link`（active）。
- 已通过：更名后旧状态目录自动迁移为 `dsh-plugin-link`，登录态、会话数与管理员保留；`/api/dsh-plugin-link/*` 返回 200，旧 `/api/dsh-plugin-claw/*` 已注销。
- 已通过：2026-12-07 微信真实往返三轮（17:09「你可以处理日常工作吗」、17:21「你好」、17:23「我要下班了」）：手机 → iLink 长轮询 → DSH 单轮 → 回复回到手机；17:21 那轮用户确认手机收到回复。
- 已增强：`get_updates_buf` 按协议建议持久化到 `state.json`，重启后从上次游标继续；`/status` 的 `weixin` 段新增 `lastPollAt`、`pollCount`、`lastError`，用来区分「长轮询停摆」与「只是没人发消息」，响应仍不含 token。
- 已通过：默认启动时自动创建 `<DSH_HOME>/link` 目录并在 `workspace.json` 注册标题为 `Link` 的工作区；`cwd` 非空时不自动建区；宿主缺少 `workspaceRegistry` 时回退默认目录。
- 已通过（机器侧）：新会话改用 `workspaceId` 创建，DSH 自动设置 cwd 并 `attachSession`；启动时还会把已映射的 peer 会话补挂进 Link。2026-12-08 实测 Link 分组的 `sessionIds` 已包含新建会话。
- 已通过：`link_push` 主动推送（2026-12-08）：微信（`context_token` 持久化）与 QQ（主动消息）均由本地会话调用后确认收到；QQ 主动消息仍受开放平台配额限制。
- 已通过：自动完成通知（2026-12-08）：定时触发的一次性会话跑完一轮后，微信收到完成摘要；`/status` 的 `notify.sent` 同步递增。
- 已通过：子代理批次通知（2026-12-08）——先让目标发一条消息刷新 `context_token`，随后收到「🤖 子代理开始」与「✅ 子代理全部完成（累计 1 个）」两条。
- 已通过：微信 + QQ 双渠道通知（2026-12-08）——`channels: [weixin, qq]` 时同一个子代理批次在两个渠道各收到开始/全部完成两条（`notify.sent` 一次批次 +4）。
- 已通过：通知设置接口（2026-12-08）——`POST /notify/config` 切换 `subagents` 后 `/status` 立即变化，`state.json` 持久化；面板「通知」页已在 GUI 确认表格与保存正常。
- 待真机确认：审批/提问的 answerer 改为 `prepend + global` 注册，先于桌面客户端的转发 answerer——此前桌面先 claim，微信/QQ 收不到提示；改动后尚未由用户实测通过。审批回复现接受允许/同意/批准并容忍标点，无关消息会提示而不是误判为拒绝。
- 未验证：面板重置二维码/保存 QQ 配置后的真实链路（会改动登录态与凭据，留给用户操作）；长回答（超过单条上限）真实分片后能否完整到达手机；扫码遇 `need_verifycode` 的交互；QQ 官方 Bot 的真实 Token 换取、WebSocket 握手与收发。

## 已知限制

- 微信 iLink 目前只有私聊；微信侧群聊能力标记为不可用。
- 工作区归属由会话创建时记录的目录（Session header）决定，**已有会话无法迁移**；旧会话要进 Link 分组只能在聊天里发 `/new` 新建一个。
- Link 工区默认开启：删除该分组后下次启动会重建；目录被删时每次建会话前会补建。不需要时把 `autoWorkspace` 设为 `false`。
- 微信主动推送依赖最近一次入站消息的 `context_token`（约 24 小时有效、每 token 约 10 条额度）：额度耗尽或过期后 iLink 以 `ret -2` 拒绝，需要对方再发一条消息；iLink 私聊有低频限制。
- QQ 主动消息受开放平台配额限制，超出会失败。
- 自动通知默认关闭；聊天来源会话不重复通知，子代理按批次聚合；没有已授权 peer / `context_token` 时发送失败并写入 `/status` 的 `notify.lastError`；多渠道时任一渠道失败只影响该渠道，成功数仍累加。
- 微信 iLink 私聊有低频限制：短时间连续发送会被限流（`ret -2`），通知已聚合但仍可能遇到；`ret -2` 同时可能表示 token 过期、额度耗尽或单条超长，不能只看时间。建议进度间隔 ≥2 分钟，持续失败时让对方发一条消息换新 token 再试。
- 空白会话在侧边栏默认不显示（DSH 只显示有消息的会话）：`/new` 后插件已建好会话并归入 Link，但要等第一条消息或在该会话里发消息后才会出现行。
- 2026-12-07 17:13 出现一次入站消息未到达适配器（手机显示已发送，映射与会话都没有记录）；重启适配器后恢复正常，原因未定位。`/status` 已带 `lastPollAt` / `pollCount`：复现时若两个值停更，说明长轮询停摆；若仍在推进，则要查 `to_user_id` 过滤与平台投递。
- 私聊的会话映射键是 `channel:account:dm`，不含用户 ID。微信只有一个授权用户时无影响，但 QQ 多个 openid 私聊会共用同一个 DSH 会话，后续要改成按人映射并做旧键迁移。
- 微信扫码遇到 `need_verifycode`（要求配对数字）时当前版本会中止并等待重新扫码。
- QQ 官方 Bot 的被动回复窗口是 60 分钟 / 私聊 4 次、群 5 次；同一 `msg_id + msg_seq` 会被去重，超限后只能用主动消息（用户可关闭）。
- QQ 图片发送需要先上传换 `file_info`，当前只实现文本发送；入站图片已支持。
- 群内 `member` 目前与 owner 拥有同样的工具面，按角色的工具白名单尚未实现。
- 插件依赖 DSH 的 `sessionController`、`session/event`、`approval/request`、`user-questions/request`；DSH 升级后需要重新核对。

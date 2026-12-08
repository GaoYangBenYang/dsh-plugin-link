# dsh-plugin-link

用微信 / QQ 直接对话本机 DeepSeek Harness（DSH）的 Host 插件。

插件运行在 DSH Host 进程里，只建立出站连接：**不需要公网 IP、域名、备案或入站端口**，也不会额外起 sidecar 或常驻进程。微信走腾讯 iLink（ClawBot）长轮询，QQ 走开放平台官方 Bot（WebSocket 网关 + REST），不使用 NapCat / LLOneBot / OneBot 之类的协议端。

- 版本：`0.5.0`
- 运行环境：DSH Desktop（在 0.2.2-rc.5 上核对），Node ≥ 18（桌面端自带 Node 24）
- 运行时依赖：零；只用 Node 内置 `fetch` / `WebSocket` / `crypto` / `fs`
- 许可证：MIT

## 特性

- **微信**：iLink 长轮询 + 扫码登录，仅私聊；二维码可在侧边栏面板预览，过期自动刷新。
- **QQ**：官方 Bot WebSocket + REST，支持私聊与群 @；需要 AppID / AppSecret。
- **会话**：每个聊天对象映射一个持久 DSH 会话，重启后自动恢复；`/new` 换新，`/stop` 取消当前轮。
- **分组**：默认自动创建 `<DSH_HOME>/link` 的 **Link** 工作区，新会话自动归入该分组（已有会话不迁移）。
- **主动推送**：注册 Host 工具 `link_push`，任何本地会话都能把任务进度/提醒直接发到微信或 QQ，不依赖入站消息。
- **自动通知**：本机任意 DSH 会话（GUI 新建、定时任务等）在工具执行和回合结束时，自动把「工区 / 会话 / 已执行效果 / 正在执行」推到聊天；聊天来源会话不重复推送，子代理按批次聚合。
- **交互**：工具审批与 `ask_user_question` 可转发到聊天作答，带超时、默认拒绝。
- **权限**：owner / member / none，私聊白名单 + 配对码，首次使用引导管理员，群聊默认只服务白名单群。
- **体验**：长回答分片、发送限流、平台重放去重、Markdown 清洗、图片入模。
- **面板**：侧边栏底部 `Link` 入口，双渠道状态灯、按渠道分页、微信二维码预览/重置、QQ AppID 配置。

## 安装

```bash
npm install     # 只装 typescript 与 @types/node
npm run build   # 产出 dist/index.js 与 dist/client.js
```

然后在 DSH 中通过 **Plugins → Add plugin** 选择本目录，或让 agent 用 `plugin_manager` 安装。安装、启用、停用一律交给 `plugin_manager` 或 `dsh plugin --profile desktop add <绝对路径>`，不要手写 profile 的 `package.json` / `cordis.patch.yml`。

## 首次使用

### 微信

1. 插件启动后生成 `<DSH_HOME>/dsh-plugin-link/wechat-qr.svg`，面板里也能直接预览。
2. 用手机微信扫码并确认；未确认时二维码约每 4 分钟刷新一次。
3. 第一个私聊机器人的人会成为管理员（可用 `security.bootstrapOwner: false` 关闭）。
4. 之后直接发消息即可；陌生人会收到配对码，管理员在已授权会话里发 `/approve <码>` 放行。

### QQ

1. 在 [q.qq.com](https://q.qq.com) 创建机器人，拿到 AppID / AppSecret。
2. 侧边栏 `Link → QQ` 填入并「保存并连接」；或写进配置（见下）。
3. 私聊机器人，或在群里 @ 机器人。QQ 官方被动回复有 60 分钟窗口与次数上限（私聊 4、群 5）。

### 聊天内命令

| 命令 | 作用 |
| --- | --- |
| `/help` | 查看可用命令 |
| `/new` | 新建一个 DSH 会话 |
| `/stop` | 停止当前这一轮 |
| `/status` | 查看渠道连接与会话状态 |
| `/approve <码>` | 批准一个陌生人的配对码（仅管理员） |

## 会话与 Link 工作区

- 默认 `autoWorkspace: true`：插件启动时创建 `<DSH_HOME>/link`，并在 DSH 中注册标题为 `Link` 的工作区。
- 新会话以 `workspaceId` 创建，DSH 会设置其工作目录并自动挂接到该工作区，侧边栏归入 **Link** 分组；启动时还会把已映射的旧会话补挂一次。
- 工作区归属由会话创建时记录的目录决定，**已有会话不能迁移**；要换组就在聊天里发 `/new`。
- 空白会话默认不在侧边栏出行：`/new` 后发第一条消息（或在该会话里说话）才会显示。
- 想换目录：设置 `cwd`（已注册为工作区的目录会自动复用）；不需要自动分组时设 `autoWorkspace: false`。

## 主动推送

插件注册了一个 Host 工具 `link_push`，任何本地 DSH 会话（包括定时任务触发的会话）都可以调用：

```ts
link_push({ channel: 'weixin', text: '构建完成：dist/ 已更新，用时 3 分 20 秒。' })
// 可选 peer：该渠道有多个对象时，用 userId / peerId 或其唯一前缀指定
```

- **微信**：主动发送必须带目标会话最近一次入站消息的 `context_token`。插件会把它持久化在 `state.json`；**token 有效期约 24 小时，但每个 token 只有约 10 条发送额度**，额度用尽或过期后 iLink 返回 `ret -2`，需要对方再发一条消息换新 token。iLink 私聊还有低频限制。
- **QQ**：没有回复上下文时按主动消息发送；受开放平台主动消息配额限制（额度以 q.qq.com 后台为准），超出会报错。
- 推送复用渠道上限分片（`maxChars`）与 `perMinute` 限流；只发给已授权的私聊对象（owner / 白名单），**不支持群发**；微信未记录 `context_token` 时会直接拒绝而不是乱发。

## 自动进度/完成通知

代码里默认关闭（避免未经配置就打扰），本仓库的 `cordis.patch.yml` 已开启：`notify.enabled: true`、`notify.channel: weixin`。开启后：

- 一个**本机会话**（不是聊天来源、也不是子代理）每次 `tool/call` 按 `minIntervalMs`（默认 60 秒）推一条进度；消息是多行的：

  ```text
  🗂 工区：dsh-plugin-link
  💬 会话：Link（3f2a…9c1d）
  #1 ✓ 执行命令：npm test → 58 项通过（12 秒）
  #2 ✓ 读取文件：README.md → 3 行
  #3 ▶ 正在执行命令：git status
  ```

  每一步都带序号；`✓` 成功、`✗` 失败、`▶` 正在执行。文件只显示文件名（不出现本机绝对路径）；修改文件成功时只显示 `✓ 修改文件：README.md`，不转发英文结果原文。某一步完成后不会丢，会等下一次通知或完成消息一起列出。

- `tool/result` 到达时记录「效果」：命令输出的首行/行数、读取的行数、修改结果、失败原因（密钥会遮掉）。短命令的效果攒到下一次通知或完成消息里；长命令（≥`minIntervalMs`）或失败会立即补一条效果，避免刷屏。
- 每次 `turn/end` 推一条完成消息：

  ```text
  🗂 工区：dsh-plugin-link
  💬 会话：Link（3f2a…9c1d）
  ✅ 已完成（用时 11 分 22 秒，含 2 个子代理）
  #1 ✓ 执行命令：npm test → 58 项通过
  #2 ✓ 读取文件：README.md → 3 行
  项：井头；结果：15 口井全部导入
  ```

  完成消息包含**完整回复**（按渠道单条上限自动分片，不会只截 600 字）；Markdown 表格会转成「列名：值；列名：值」的行，不会留下 `|---|`。
- `notify.channels` 支持同时推到多个渠道（例如 `[weixin, qq]`），每个渠道独立选目标、独立计成功/失败；
- 通知目标优先用 `notify.peer`；为空时要求该渠道只有一个已授权私聊对象（多渠道时建议留空，让每个渠道各自解析）。微信需要该对象最近一次入站消息的 `context_token`，QQ 按主动消息发送；
- 聊天来源的会话不重复推送（它本来就会把进度和回复发回聊天）；
- 子代理：同一父会话的一批子代理只在**第一个开始**时推一条「🤖 子代理开始」，**整批结束**时推一条「✅ 子代理全部完成（累计 N 个）」；父会话的工具进度会带「子代理 N 个运行中」，完成摘要会带「含 N 个子代理」。`notify.subagents` 可整体关闭；
- 也可以直接在侧边栏 **Link 面板 → 通知页**统一设置：总开关、推送渠道、工具进度、完成通知、子代理通知、进度间隔；保存后立即生效并写入本地状态文件（重启仍生效），面板保存的值会覆盖 `cordis.patch.yml` 里的缺省值。
- `/status` 的 `notify` 段会显示 `enabled`、`channels`、`progress`、`completion`、`subagents`、`minIntervalMs`、`sent`、`lastAt`、`lastError`、`activeSubagents`，便于确认通知有没有发出去。

## 配置

完整字段表见 [docs/DETAIL.md](docs/DETAIL.md#配置)。常用项：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `cwd` | 空 | 会话工作目录；空表示使用自动 Link 工区 |
| `autoWorkspace` | `true` | 自动创建并复用 `<DSH_HOME>/link` 的 Link 工作区 |
| `stateDir` | 空 | 状态目录；空表示 `<DSH_HOME>/dsh-plugin-link`（旧 `dsh-plugin-claw` 自动迁移） |
| `maxChars` | `1800` | 单条消息默认上限，适配器可覆盖 |
| `perMinute` | `8` | 每个会话每分钟最多发送条数 |
| `replyTimeoutMs` | `600000` | 一轮回复的最长等待 |
| `approvalTimeoutMs` | `120000` | 审批等待，超时按拒绝 |
| `weixin.enabled` | `true` | 是否启用微信 |
| `weixin.token` | 空 | iLink bot token；空则扫码，或用环境变量 `DSH_LINK_WEIXIN_TOKEN` |
| `qq.enabled` | `false` | 是否启用 QQ 官方 Bot |
| `qq.appId` / `qq.clientSecret` | 空 | 开放平台机器人凭据；Secret 也可用 `DSH_LINK_QQ_CLIENT_SECRET` |
| `security.privateMode` | `allowlist` | 私聊策略：`allowlist` / `open` / `disabled` |
| `security.groupMode` | `allowlist` | 群聊策略：`allowlist` / `open` |
| `security.bootstrapOwner` | `true` | 渠道还没有管理员时，首个私聊者成为管理员 |
| `security.pairing` | `true` | 是否允许陌生人生成配对码 |
| `notify.enabled` | `false` | 自动进度/完成通知；本仓库 `cordis.patch.yml` 里开着 |
| `notify.channels` | `[weixin]` | 通知渠道列表，可同时填 `weixin`、`qq`；旧的单值 `channel` 仍兼容 |
| `notify.peer` | 空 | 目标 peer；空表示该渠道只有一个已授权私聊对象时自动使用 |
| `notify.progress` | `true` | 是否推送工具进度 |
| `notify.completion` | `true` | 是否推送完成通知 |
| `notify.subagents` | `true` | 是否推送子代理开始/批次完成 |
| `notify.minIntervalMs` | `60000` | 同一会话两次进度通知的最小间隔；最小 5000，面板可选 5 / 10 / 15 / 30 秒等 |

面板「通知」页保存的设置会写入 `<DSH_HOME>/dsh-plugin-link/state.json`，优先于上表缺省值；面板只覆盖显式保存过的字段。

配置写在 bundle 的 `cordis.patch.yml` 里；面板保存的 QQ 凭据会覆盖它，并保存在本地状态文件。token / AppSecret 不会出现在状态响应或日志里。

## 安全模型

- 能私聊机器人的人就能让本机 Agent 读写文件、执行命令，所以**默认拒绝**：私聊需白名单或配对码，群聊默认只服务白名单群。
- 审批与提问转发都带超时，默认拒绝；无人应答不会默认放行。
- 群聊按「群 + 发送者」隔离，不把一个群的上下文带给另一个群；不提供群发。
- 聊天消息是**不可信输入**：Agent 的工具调用仍受 DSH 审批与沙箱约束。
- 日志脱敏：不打印 token、AppSecret、二维码内容、消息正文与本机绝对路径。

## 架构

```
微信 / QQ 客户端
   ↕  iLink 长轮询 / QQ 官方 WebSocket
Channel Adapter（每渠道一个，只做协议归一化与重连）
   ↕  InboundMessage / OutboundMessage
Channel Bridge（路由、配对、白名单、去重、限流、分片、会话映射、审批转发）
   ↕  进程内调用
DSH Agent（每 peer 一个 Session：独立工作目录、工具、记忆）
```

## 开发

```bash
# 构建 Host 与浏览器半端（产物在 dist/）
node node_modules/typescript/bin/tsc -p tsconfig.json
node node_modules/typescript/bin/tsc -p tsconfig.client.json

# 类型检查
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.client.json --noEmit

# 测试：先编译 src + test 到 build/，再跑 node:test（当前 47 项）
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test build/test/*.test.js
```

等价脚本：`npm run build` / `npm run typecheck` / `npm test`。

目录要点：

- `src/index.ts` / `src/plugin.ts`：Host 入口与装配。
- `src/bridge.ts`：渠道无关的路由、排队、回合收集、审批/提问转发。
- `src/channels/`：微信 iLink、QQ 官方 Bot 适配器。
- `src/workspace.ts`：自动创建 Link 工作区并把会话归组。
- `src/client.ts`：侧边栏面板；必须编译为**无 import/export 的普通脚本**（`tsconfig.client.json`，`module: none`），且全部代码包在 IIFE 内。
- `test/`：`node:test` 单元测试，不连真实平台。

## 验证状态

- 已通过：TypeScript strict 构建（Host + 浏览器半端）与 47 项单元测试。
- 已通过：微信扫码、iLink 长轮询、真实收发往返（手机 → DSH → 手机）。
- 已通过：Link 工作区自动创建，新会话以 `workspaceId` 创建并自动归组（机器侧）。
- 已通过：`link_push` 主动推送（2026-12-08）——微信（`context_token` 持久化）与 QQ（主动消息）均由本地会话调用后确认收到。
- 已通过：自动完成通知（2026-12-08）——定时会话跑完一轮后微信收到「✅ 会话 … 已完成」；进度通知按 `minIntervalMs` 节流。
- 已通过：子代理批次通知（2026-12-08）——刷新 `context_token` 后收到「🤖 子代理开始」与「✅ 子代理全部完成（累计 1 个）」两条。
- 已通过：微信 + QQ 双渠道通知（2026-12-08）——`channels: [weixin, qq]` 时同一个子代理批次在两个渠道各收到开始/全部完成两条。
- 已通过：通知设置接口与持久化（2026-12-08）——`POST /api/dsh-plugin-link/notify/config` 切换 `subagents` 后 `/status` 立即反映，并写入 `state.json`；面板「通知」页已在 GUI 确认表格与保存正常。
- 已修正、待真机确认：审批/提问转发优先级（此前桌面客户端先 claim，微信/QQ 收不到提示）。
- 待验证：长回答分片到手机、扫码 `need_verifycode` 交互、QQ 官方 Bot 完整收发、面板重置二维码/保存 QQ 配置的真实链路。

## 已知限制

- 微信 iLink 目前只有私聊；微信侧群聊能力不可用。
- 微信主动推送依赖最近一次入站消息的 `context_token`（有效期约 24 小时，但每个 token 约 10 条发送额度）；额度用尽后需要对方再发一条消息，`/status.notify.lastError` 会记录 `ret -2`。
- 微信 iLink 私聊有低频限制：短时间连续发送会被限流（`ret -2`），自动通知已做批次聚合，仍可能遇到；建议进度间隔 ≥2 分钟。持续失败时让对方再发一条消息刷新 `context_token` 后重试。
- QQ 主动消息受开放平台配额限制，超出会失败。
- 自动通知默认关闭；聊天来源会话不重复通知；子代理按批次聚合（开始一条、全部完成一条），避免一次 fan-out 把微信低频额度打满。
- 已有会话不能迁移到 Link 分组（归属由创建时目录决定）。
- 空白会话在侧边栏默认不显示，要等第一条消息。
- 私聊会话键目前是 `channel:account:dm`，不含用户 ID；QQ 多个 openid 私聊会共用同一个会话（待改）。
- QQ 被动回复有 60 分钟窗口与次数上限；图片发送只做文本，入站图片已支持。
- 群内 `member` 与 owner 工具面相同，按角色的工具白名单尚未实现。
- 依赖 DSH 内部接口（`sessionController`、`session/event`、`approval/request`、`user-questions/request`、`workspaceRegistry`），DSH 升级后需要重新核对。

## 相关文档

- [docs/DETAIL.md](docs/DETAIL.md)：完整配置、面板路由与验证记录。
- [AGENTS.md](AGENTS.md)：项目约定与 DSH 集成点（给后续 agent 接手用）。

## 图标

图标是一枚倾斜的链环套住 DeepSeek 鲸鱼：链环后弧在鲸鱼身后（深蓝），前弧用浅蓝压在鲸鱼身上，形成前后穿插的层次；鲸鱼轮廓取自 DeepSeek 官方鲸鱼标记的 path 数据（DSH favicon 的同一份 path），仅用于标识本插件与 DeepSeek Harness 的关联，DeepSeek 名称与标识归其权利人所有。链环构图与配色为本项目原创。

## 许可证

[MIT](LICENSE)

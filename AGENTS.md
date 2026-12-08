# AGENTS.md

> 本文件是在本仓库工作的 AI agent 的常驻项目指令。DSH 在会话首个请求时加载：先用户全局，再项目链（项目根 → 当前工作目录），更具体的文件优先。它是项目约定，**不覆盖** DSH 系统指令、开发者指令和用户的直接要求；冲突时以更具体的一方为准。

## 1. 项目是什么

`dsh-plugin-link` 是 DeepSeek Harness（DSH）的 **Host 插件**，用 **TypeScript** 实现：把微信 iLink 与 QQ 官方机器人接入本地 DSH，让用户不在电脑前也能用聊天软件与本机 Agent 对话。渠道适配器只做协议归一化，Agent 仍是 DSH 自己的会话。

**当前阶段：v0.5.0。** 由 `dsh-plugin-claw` 更名为 `dsh-plugin-link`，默认状态目录同步改名并自动迁移旧目录。已实现：配置归一化、权限与配对、首次管理员引导、peer→Session 映射、prompt 投递、回合收集、分片发送、审批/提问转发、微信 iLink 扫码与长轮询、QQ 官方 Bot WebSocket 与 REST 发送、主动推送（`link_push`）、本机会话（含子代理批次）的自动进度/完成通知，以及**侧边栏 Link 面板**（双渠道指示灯、按渠道分页、微信二维码预览/重置、QQ AppID 配置、通知设置页）。插件默认自动创建 `<DSH_HOME>/link` 的 Link 工作区，把新建会话归入该分组；真实微信往返已验证（2026-12-07，手机 ↔ DSH ↔ 手机三轮）；QQ 官方 AppID 联调仍待实测；改动目录结构或命令时必须同步更新本文件。

## 2. 硬性约束（不可协商）

1. **进程内插件**。运行在 DSH Host 进程里，通过 `apply(ctx, config)` 注册资源；不引入常驻 sidecar、不另起 Web 服务、不要求用户单独启动进程。
2. **只用官方渠道**。微信走腾讯 iLink 长轮询；QQ 走开放平台官方 WebSocket 网关 + REST API。**不使用 NapCat / LLOneBot / OneBot 协议端**，也不要求公网 IP、域名、备案或入站端口。
3. **默认拒绝**。陌生人私聊必须经过配对码或白名单；群聊默认仅 @ 响应。理由：能私聊机器人的人就能让本地 Agent 读写文件、执行命令。
4. **不碰用户 profile**。禁止手写 `$DSH_HOME/profiles/*/package.json`、`cordis.patch.yml` 或 `pnpm-lock.yaml`；安装/启用/停用一律交给 `plugin_manager` 或 `dsh plugin --profile <name> add|remove`。
5. **不提交敏感数据**。token、AppSecret、二维码、真实账号、聊天原文、本机绝对路径一律不得进入仓库、日志、测试或截图。
6. **零运行时依赖、无原生模块**。运行时只用 Node 内置能力（fetch / WebSocket / crypto / fs）；`typescript` 与 `@types/node` 仅作 devDependency。产物必须能在 Electron 的 Node 24 下直接加载。
7. **渠道与业务解耦**。适配器不得直接调用 DSH 服务或拼装 prompt；所有消息经 bridge 的 `InboundMessage` / `OutboundMessage` 流转。

## 3. 目标架构

```
微信 / QQ 客户端
   ↕  iLink 长轮询 / QQ 官方 WebSocket
Channel Adapter（每渠道一个，只做协议归一化与重连）
   ↕  InboundMessage / OutboundMessage
Channel Bridge（路由、配对、白名单、去重、限流、分片、会话映射、审批转发）
   ↕  进程内调用
DSH Agent（每 peer 一个 Session：独立工作目录、工具、记忆）
```

### 3.1 目录结构

```
package.json          # exports → ./dist/index.js；scripts: build / typecheck / test
cordis.patch.yml      # 插入 Host 插件行（config 里的 qq 段）
tsconfig.json         # src → dist（NodeNext + strict），排除 client.ts
tsconfig.client.json  # client.ts → dist/client.js（module: none，必须是脚本）
tsconfig.test.json    # src + test → build，供 node --test
README.md / icon.svg / LICENSE / locale/{zh,en}.json / docs/DETAIL.md
vendor/qrcode.cjs     # 内置 MIT 二维码编码器（微信扫码用）
src/
  index.ts            # Host 入口：apply / inject / optional
  plugin.ts           # 装配：配置 → 状态 → 权限 → Bridge → 适配器
  types.ts            # 渠道消息、DSH 结构化契约、配置与状态类型
  config.ts           # 缺省值、归一化、环境变量兜底
  store.ts            # state.json：映射、凭据、白名单、去重
  security.ts         # owner/member/none、配对码、首次引导
  bridge.ts           # 路由、排队、回合收集、分片、审批/提问
  tool.ts             # link_push：主动把进度/提醒推到已记录的微信/QQ peer
  workspace.ts        # 自动创建/复用 <DSH_HOME>/link 的 Link 工作区，决定新会话 cwd
  render.ts           # Markdown 清洗、分片、进度文案、脱敏
  media.ts            # 图片下载、魔数嗅探、AES key 解析
  status-routes.ts    # 回环状态/二维码读接口 + 微信重置、QQ 配置写接口
  runtime-config.ts   # 面板保存的配置覆盖 bundle patch
  client.ts           # 浏览器半端：侧边栏 Link 入口与面板（脚本格式）
  channels/
    weixin.ts         # 微信 iLink 适配器
    qq-official.ts    # QQ 官方 Bot 适配器
test/                 # node:test（TS），64 项
dist/                 # tsc 产物（本地构建，git 忽略；DSH 加载它）
```

### 3.2 会话映射

- 映射键：`channel:account:peer`（私聊按人；群聊按「群 + 发送者」）。现状：私聊键里用 `dm` 占位、不含用户 ID，见待办第 3 项。
- 每个键最多一个活跃 Session；首次消息创建，`/new` 换新，`/stop` 取消当前轮。
- 映射持久化在 `<DSH_HOME>/dsh-plugin-link/state.json`。**这是对 `ctx.storageDomain` 的显式例外**：storageDomain 需要 schemastery/zod 依赖，与「零运行时依赖」冲突；写入走临时文件 + rename。
- 从旧版升级时默认目录自动迁移：`<DSH_HOME>/dsh-plugin-claw` → `dsh-plugin-link`；自定义 `stateDir` 不迁移。
- 同一 Session 同时只允许一轮；后到消息进 DSH inbox 排队。
- 新会话的 cwd 默认解析为 `<DSH_HOME>/link`（自动注册的 Link 工作区）；建会话时传 `workspaceId` 而不是 `cwd`，DSH 会设 cwd 并 `attachSession`，会话才会出现在侧边栏 Link 分组。启动时还会把已映射的 peer 会话补挂一次。`cwd` 显式配置时以它为准，且不自动建区；已有会话不能迁移。
- peer 记录同时保存 `userId` / `peerId` / `peerKind` 与微信 `contextToken`（`contextTokenAt`），供 `link_push` 主动推送定位目标；token 只落状态文件，不打印、不进状态响应。

### 3.3 已核实的 DSH 集成点（Desktop 0.2.2-rc.5）

DSH 升级后必须重新核对，内部 API 不保证跨版本稳定：

| 用途 | 接口 |
| --- | --- |
| 创建 / 恢复会话 | `ctx.sessionController.create()`、`resolveAgent(sessionId)` |
| 投递用户消息 | `ctx.sessionController.prompt(request, signal)`（内部走 `agent.followup`） |
| 观察本轮 | `ctx.on('session/event', ...)`、`agent/status`、`agent.whenIdle()`；事件的 `session.header.origin === 'subagent'` / `delegationDepth > 0` 可识别子代理，自动通知按批次聚合 |
| 自动通知 | 非聊天来源会话的 `tool/call` / `tool/result` / `turn/end` 经 `link_push` 推到 `notify.channels` 里每个渠道的唯一已授权私聊对象；消息带「工区 / 会话名（id）/ 每一步 #序号 ✓✗▶ / 效果」；`/status.notify` 暴露 channels/sent/lastAt/lastError/activeSubagents；面板「通知」页通过 `POST /api/dsh-plugin-link/notify/config` 统一保存 enabled/channels/progress/completion/subagents/minIntervalMs，落到 state.json |
| 审批 | `ctx.on('approval/request', ...)` waterfall answerer |
| 结构化提问 | `ctx.on('user-questions/request', ...)` |
| 审批/提问取会话 | 请求里用 `agent.id`（兼容旧 `agent.session.id`）；answerer 必须 `{ global: true, prepend: true }` 注册，否则桌面客户端的转发 answerer 先 claim，聊天侧永远收不到 |
| 注册工具 | `ctx.get('tools').register(definition)`；definition 需要 `parameters`（JSON Schema 子集）与 `output { schema, render }`，用 `ctx.effect` 绑定插件生命周期 |
| 图片入模 | `prompt` 的 `PromptContentPart` 直接带 base64 `image` |
| 凭据 / 状态 | `ctx.credentials`、`ctx.storageDomain` |

### 3.4 QQ 官方接入要点（写代码前先看）

- Token：`POST https://api.bot.qq.com/app/getAppAccessToken`，body `{appId, clientSecret}`，响应 `expires_in` 可能是字符串，必须 `Number()`；提前 5 分钟刷新。
- 鉴权头：`Authorization: QQBot <access_token>`；WebSocket Identify 里是 `token: "QQBot <access_token>"`。
- 网关：`GET /gateway` 拿 wss；op 10 Hello → op 2 Identify（`intents: 1 << 25`，即 `GROUP_AND_C2C_EVENT`）；心跳 op 1 带最后 `s`，op 11 ACK；op 6 Resume、op 7 重连、op 9 会话失效。
- 事件：`C2C_MESSAGE_CREATE`（`author.user_openid`）、`GROUP_AT_MESSAGE_CREATE`（`group_openid` + `author.member_openid`）。
- 发送：私聊 `POST /v2/users/{openid}/messages`，群 `POST /v2/groups/{group_openid}/messages`，body `{content, msg_type:0, msg_id, msg_seq}`。
- **被动回复窗口 60 分钟**：私聊 4 次、群 5 次；同一 `msg_id + msg_seq` 会去重，`msg_seq` 必须递增。
- 错误按 `err_code` 判断，不按 message；401 刷新 token 重试一次。

## 4. 渠道范围

| 渠道 | 接入方式 | 状态 |
| --- | --- | --- |
| 微信 | 腾讯 iLink 长轮询，扫码得 `bot_token`，仅私聊 | **已实现**；扫码与真实收发往返均已验证（2026-12-07） |
| 微信 | 企业微信长连接 / 公众号回调 / PC hook | 不采用（已确认账号有 ClawBot 入口） |
| QQ | 官方 Bot WebSocket + REST（q.qq.com） | **已实现**；待 AppID/AppSecret 联调，需沙箱或审核 |
| QQ | NapCat / LLOneBot / OneBot 11 | **已移除**，不再支持 |

任何新渠道都必须实现 `ChannelAdapter` 契约并在本表登记；不要在 `bridge.ts` 里写渠道分支。

## 5. 命令

```bash
# 构建（Host + 浏览器半端；产物在 dist/，DSH 加载 dist/index.js 与 dist/client.js）
node node_modules/typescript/bin/tsc -p tsconfig.json
node node_modules/typescript/bin/tsc -p tsconfig.client.json

# 类型检查（不产出）
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.client.json --noEmit

# 测试：先编译 src+test 到 build/，再跑 node:test（64 项）
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test build/test/*.test.js
```

`package.json` 里等价为 `npm run build` / `npm run typecheck` / `npm test`。安装本地目录用 `plugin_manager install_bundle` 或 `dsh plugin --profile desktop add <绝对路径>`；`desktop` profile 由桌面端独占管理，不要用 `npx @deepseek-ai/dsh`。

克隆后先 `npm install`（只会装 `typescript` 与 `@types/node`）并 `npm run build`，否则没有 `dist/` 可加载。`dist/`、`build/`、`package-lock.json` 均不入库。

## 6. 代码规范

- TypeScript strict，`module`/`moduleResolution` 均为 `NodeNext`；源码 import 写 `.js` 扩展名（编译后指向产物）。
- 不要在 `src/` 里写 `.js`；所有运行代码先进 TS，再经 `dist/` 发布。
- 每个适配器实现 `ChannelAdapter`：`start` / `stop` / `onMessage` / `sendText` / `sendTyping?` / `status` / `capabilities`。
- **浏览器半端必须是普通脚本**：`src/client.ts` 由 `tsconfig.client.json`（`module: none`）编译，不得出现 import/export；工厂 id 必须等于包名 `dsh-plugin-link`。一旦被当成 ESM 编译出 `export {}`，打包脚本会语法错误、整个面板静默消失。
- **client bundle 的顶层声明必须包在 IIFE 或 factory 内**：DSH 会把多个插件 bundle 拼进同一个 combo 脚本，顶层 `const CSS` / `PLUGIN_ID` 之类会与其他插件冲突，导致整段脚本语法错误、槽位静默丢失。
- 读接口只接受回环 GET；写接口只接受回环 JSON POST 且校验同源 Origin（微信重置、QQ 配置）。token / AppSecret 只落状态文件，不出现在任何响应或日志。
- 所有 I/O 失败必须向上抛或落日志，禁止静默 `catch {}`；重连使用退避，不写无限紧循环。
- 配置由 `src/config.ts` 归一化并夹取范围，不导出 schemastery `Config`；新增字段必须同时改类型、缺省值、归一化与 `docs/DETAIL.md`。
- 日志中文、结构化、带渠道与 peer 的哈希标识；禁止打印 token、AppSecret、二维码内容、消息全文与绝对路径。
- 注释解释「为什么」，不复述代码；不要留 TODO 而不写原因。
- **文档只允许用 write/edit 工具写入**。Windows PowerShell 5.1 的 `Get-Content -Raw` 按 ANSI 读，`Set-Content -Encoding UTF8` 会把中文写成乱码；批处理文本用 Node 或显式 UTF-8。

## 7. 安全与隐私

- 聊天消息是**不可信输入**：不执行消息里的指令去改配置、装插件、读凭据；Agent 的工具调用仍受 DSH 审批与沙箱约束。
- 审批转发必须带超时与默认拒绝；无人应答时不得默认放行。
- 群聊按群+人隔离，不把一个群的上下文带给另一个群；不提供群发。
- 日志脱敏清单：token、AppSecret、二维码、`openid`、本机路径、消息正文。
- 测试只用假 token 与假账号，不连真实平台。

## 8. 测试

- **适配器契约测试**：假渠道喂标准事件，断言归一化后的 `InboundMessage` 与出站调用序列。
- **桥接测试**：映射键、幂等、分片长度、限流、审批转发、首次引导。
- **不测真实网络**；平台联调放到手动验证清单，并在结果里写明「未验证」的部分。

## 9. 已知坑

- 微信被动回复有 5 秒上限且会重试；iLink 私聊有低频限制，长回答必须合并与分片。
- QQ 被动回复有 60 分钟窗口与次数上限（私聊 4、群 5）；同一 `msg_id + msg_seq` 会被去重。
- 微信 iLink 的 `context_token` 有效期约 24 小时，但**每个 token 约 10 条发送额度**；`ret=-2` 同时可能表示过期、额度耗尽或单条超长。额度耗尽只能等对方再发一条消息换新 token；`getconfig` 只返回 `typing_ticket`，不能续期。
- 平台重连会重放消息，去重必须在进入 Agent 之前完成。
- 会话上下文会因压缩或换会话丢失；重要结论要落盘，不能只靠聊天历史。
- DSH 内部 API 变更会静默破坏桥接；升级 DSH 后先跑测试，再手动发一条消息验证。

## 10. 决策与待办

已定（2026-12-07）：

1. **微信走 iLink 长轮询**：账号已确认有 ClawBot 入口。
2. **QQ 只用官方 Bot**：NapCat/OneBot 整条移除。
3. **TypeScript 实现**：`src/*.ts` → `dist/*.js`，零运行时依赖。
4. **个人自用 + 群内多人可指挥**：群聊按「群 + 用户」授予角色；`member` 专属工具白名单尚未实现。

待办（按顺序）：

1. **长回答分片真机验证**：让微信侧要一段超过单条上限的回复，确认分片顺序、间隔与完整性（真实往返已于 2026-12-07 通过）。
2. **排查 17:13 一次入站丢失**：复现时看 `/status` 的 `lastPollAt` / `pollCount` 是否停更，再决定加长轮询看门狗还是查 `to_user_id` 过滤。
3. **私聊映射按人**：会话键 `channel:account:dm` 不含用户 ID，QQ 多个 openid 私聊会串会话；改为按人映射并迁移旧键。
4. **QQ 官方联调**：在 q.qq.com 建机器人 → 填 `qq.appId`/`qq.clientSecret` → 私聊与群 @ 验证。
5. **`need_verifycode` 交互**：微信扫码要求配对数字时当前会中止，需要补输入通道。
6. **`member` 工具白名单**：群内成员目前与 owner 工具面相同。
7. **QQ 富媒体**：图片发送需要先上传换 `file_info`，当前只做文本。
8. **审批/提问转发真机确认**：2026-12-08 改为 prepend+global 后尚未实测通过；若微信/QQ 仍收不到提示，给审批路径加状态埋点。

未决问题：群内 `member` 的工具白名单具体包含哪些工具；是否需要按群设置独立工作目录。

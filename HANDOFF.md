# HANDOFF — dsh-plugin-link

> 给新工作区会话的交接说明。先读本文件，再读 [AGENTS.md](AGENTS.md) 与 [docs/DETAIL.md](docs/DETAIL.md)。
> 生成时间：2026-12-07。原因：项目目录从 `dsh-plugin-claw` 改名为 `dsh-plugin-link`，DSH 会话按 cwd 绑定，旧会话无法迁入新工作区。

## 项目是什么

`dsh-plugin-link` 是 DeepSeek Harness（DSH）的 Host 插件：把**微信 iLink** 与 **QQ 官方机器人**接入本地 DSH，让用户不在电脑前也能用聊天软件指挥本机 Agent。TypeScript 实现，零运行时依赖，产物在 `dist/`。

- 版本：`0.5.0`
- 本地目录：`C:\Repositories\C\dsh-plugin-link`
- 远程：`https://github.com/GaoYangBenYang/dsh-plugin-link`（分支 `main`）
- 已安装进 `desktop` profile，侧边栏底部有 `Link` 入口

## 已实现能力

- 微信：iLink 扫码登录、长轮询、仅私聊；面板可预览二维码、重置登录。
- QQ：官方 Bot WebSocket + REST；面板可保存 AppID/AppSecret 并热重启适配器。
- 权限：owner / member / none、配对码、首次管理员引导；群聊默认仅 @ 响应。
- 消息：peer→Session 映射、prompt 投递、回合收集、分片、限流、去重。
- 交互：工具审批与 `ask_user_question` 转发到聊天。
- 状态：回环只读路由 + 两个受控写接口（`/api/dsh-plugin-link/*`）。

## 当前验证状态

- 构建三套均通过：Host、client、test；`28` 项单元测试通过。
- 安装后插件行 active；侧边栏 slot `dsh-plugin-link` active。
- 更名时旧状态目录已自动迁移，登录态、peers、owners、QQ 配置保留。
- `GET /api/dsh-plugin-link/status` 返回 200；`weixin` 段新增 `lastPollAt` / `pollCount` / `lastError`（2026-12-07 加），响应仍不含 token。
- **微信真实往返已通过（2026-12-07）**：17:09「你可以处理日常工作吗」、17:21「你好」、17:23「我要下班了」三轮，均为「手机消息 → DSH 单轮 → 回复回到手机」；17:21 那轮用户确认手机收到回复，17:23 是收到回复后连发的第二条，说明不是只收开机后的第一条。
- iLink 长轮询游标 `get_updates_buf` 已持久化到 `state.json`，重启后从上次位置续传。
- 2026-12-07 17:13 曾有一次入站消息未到达（手机显示已发送，映射与会话无记录），重启适配器后恢复，原因未定位；复现时先看 `/status` 的 `lastPollAt` / `pollCount` 是否停更。
- QQ 显示 `configured: true, connected: true`；凭据保存在 `<DSH_HOME>/dsh-plugin-link/state.json`，**不要在文档、日志或聊天中复述 token/AppSecret**。

## 待办（按优先级）

1. **长回答分片真机验证**：在微信里要一段超过 1800 字的回复，确认分片顺序、间隔与内容完整。
2. **排查 17:13 一次入站丢失**：复现时看 `/status` 的 `lastPollAt` / `pollCount`；若停更就给长轮询加看门狗（超时自动中止并重启轮询），若仍在推进则查 `to_user_id` 过滤与平台投递。
3. **私聊映射按人**：会话键目前是 `channel:account:dm`，QQ 多个 openid 私聊会串同一个会话；改成含用户 ID 并迁移旧键。
4. **`need_verifycode` 交互**：微信扫码要求配对数字时当前会中止，需要补输入通道。
5. **`member` 工具白名单**：群内成员目前与 owner 工具面相同。
6. **QQ 富媒体**：图片发送需要先上传换 `file_info`，当前只做文本。
7. 面板内补充更多配置项（可选）。

## 关键约束（改动前必读）

- `src/client.ts` 必须编译成**无 import/export 的普通脚本**（`tsconfig.client.json`，`module: none`），且全部代码包在 IIFE 内；DSH 会把多个插件 bundle 拼进同一 combo 脚本。
- 不手写用户 profile 的 `package.json` / `cordis.patch.yml` / `pnpm-lock.yaml`；安装、启停走 `plugin_manager`。
- 写接口只接受回环 JSON POST，并校验同源 `Origin`；token / AppSecret 只落状态文件，不出现在响应或日志。
- 状态目录：`<DSH_HOME>/dsh-plugin-link`；保留从旧 `dsh-plugin-claw` 自动迁移的逻辑。
- `state.json` 里的 `getUpdatesBuf` 是 iLink 长轮询游标，用于重启续传；除非重新扫码，否则不要清空。
- 环境变量：`DSH_LINK_*` 优先，旧 `DSH_CLAW_*` 仍兼容。

## 常用命令

```bash
node node_modules/typescript/bin/tsc -p tsconfig.json
node node_modules/typescript/bin/tsc -p tsconfig.client.json
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test build/test/*.test.js
```

或 `npm run build` / `npm run typecheck` / `npm test`。安装本地目录用 `plugin_manager install_bundle`，目标为本目录绝对路径。

## 建议的接手顺序

1. `node node_modules/typescript/bin/tsc -p tsconfig.test.json` 后 `node --test build/test/*.test.js`，确认 28 项通过（本机 `npm.ps1` 被执行策略拦截，用 node 直跑）。
2. 读 `GET http://127.0.0.1:<GUI端口>/api/dsh-plugin-link/status`：微信 `lastPollAt` 应在近 40 秒内、`pollCount` 递增；停更即长轮询停摆。
3. 微信真实收发已通过；如需再验，发一条消息看 `lastEventAt` 变化和对应会话文件是否新增回合。
4. 从待办第 1 项开始继续。

## 旧会话说明

旧会话仍在 `C:\Users\GaoYang\.dsh\sessions\--C-Repositories-C-dsh-plugin-claw--\`，GUI 的「未分组」里可能还能打开；不要手动改 session header 或 `workspace.json` 来强行迁移。需要旧对话内容时直接读该目录下的会话，或让旧工作区会话导出。

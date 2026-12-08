/**
 * Link 状态面板（浏览器半端）。
 *
 * 侧边栏底部只保留两个渠道指示灯（微信、QQ），文字省去；
 * 弹层按渠道分页：微信页提供二维码预览与重置，QQ 页提供 AppID/AppSecret 配置。
 * 全部代码包在 IIFE 内，避免与其它插件的 combo 脚本顶层声明冲突。
 */

declare const window: any
declare const document: any
declare const fetch: any

;(function () {
const PLUGIN_ID = 'dsh-plugin-link'
const STATUS_URL = '/api/dsh-plugin-link/status'
const QR_URL = '/api/dsh-plugin-link/wechat-qr.svg'
const WEIXIN_RESET_URL = '/api/dsh-plugin-link/weixin/reset'
const QQ_CONFIG_URL = '/api/dsh-plugin-link/qq/config'
const NOTIFY_CONFIG_URL = '/api/dsh-plugin-link/notify/config'
const STYLE_ID = 'dsh-plugin-link-styles'

// simple-icons（CC0 1.0）的微信 / QQ 官方品牌路径，内嵌以避免外部资源请求。
const WECHAT_ICON = 'M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z'
const QQ_ICON = 'M21.395 15.035a40 40 0 0 0-.803-2.264l-1.079-2.695c.001-.032.014-.562.014-.836C19.526 4.632 17.351 0 12 0S4.474 4.632 4.474 9.241c0 .274.013.804.014.836l-1.08 2.695a39 39 0 0 0-.802 2.264c-1.021 3.283-.69 4.643-.438 4.673.54.065 2.103-2.472 2.103-2.472 0 1.469.756 3.387 2.394 4.771-.612.188-1.363.479-1.845.835-.434.32-.379.646-.301.778.343.578 5.883.369 7.482.189 1.6.18 7.14.389 7.483-.189.078-.132.132-.458-.301-.778-.483-.356-1.233-.646-1.846-.836 1.637-1.384 2.393-3.302 2.393-4.771 0 0 1.563 2.537 2.103 2.472.251-.03.581-1.39-.438-4.673'

const CSS = `
.dsh-link {
  --dsh-link-surface: #FFFFFF;
  --dsh-link-fg: #1F2329;
  --dsh-link-muted: #5B6472;
  --dsh-link-border: #E4E6EB;
  --dsh-link-accent: #4D6BFE;
  --dsh-link-accent-strong: #3A4FD4;
  --dsh-link-accent-soft: color-mix(in srgb, var(--dsh-link-accent) 11%, transparent);
  --dsh-link-success: #15803D;
  --dsh-link-warn: #B45309;
  --dsh-link-danger: #D0342C;
  --dsh-link-hover: color-mix(in srgb, var(--dsh-link-fg) 6%, transparent);
  --dsh-link-soft: color-mix(in srgb, var(--dsh-link-fg) 3.5%, transparent);
  --dsh-link-font: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
  --dsh-link-mono: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
  color-scheme: light;
  font-family: var(--dsh-link-font);
  color: var(--dsh-link-fg);
}
@media (prefers-color-scheme: dark) {
  .dsh-link {
    --dsh-link-surface: #272830;
    --dsh-link-fg: #E8EAF0;
    --dsh-link-muted: #9BA3B0;
    --dsh-link-border: #373A43;
    --dsh-link-accent: #6E86FF;
    --dsh-link-accent-strong: #7E94FF;
    --dsh-link-success: #3DD68C;
    --dsh-link-warn: #FBBF24;
    --dsh-link-danger: #F87171;
    color-scheme: dark;
  }
}
/* 与 deepseek-usage 相同的做法：让 footer 动作容器可换行，入口独占一整行。 */
div:has(> [data-slot='sidebar.footer.action']) { flex-wrap: wrap; }
.dsh-link-seat-layer {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 100%;
  width: 100%;
  min-width: 0;
  height: 32px;
  margin: 0;
}
.dsh-link-seat {
  appearance: none;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 32px;
  min-height: 32px;
  padding: 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsh-link-fg);
  font-family: var(--dsh-link-font);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color .15s ease;
}
.dsh-link-seat:hover { background: var(--dsh-link-hover); }
.dsh-link-seat:active { background: var(--dsh-link-soft); }
.dsh-link-seat:focus { outline: none; }
.dsh-link-seat:focus-visible { outline: 2px solid var(--dsh-link-accent); outline-offset: -2px; }
.dsh-link-seat-brand {
  flex: 0 0 auto;
  font-size: 13px;
  font-weight: 650;
  line-height: 1;
  color: var(--dsh-link-fg);
  letter-spacing: .01em;
}
.dsh-link-seat-channels {
  margin-left: auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.dsh-link-seat-channel {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  line-height: 1;
  color: var(--dsh-link-muted);
  white-space: nowrap;
}
.dsh-link-brand-icon {
  width: 14px;
  height: 14px;
  display: block;
  flex: 0 0 auto;
}
.dsh-link-brand-icon--wechat { color: #07C160; }
.dsh-link-brand-icon--qq { color: #12B7F5; }
.dsh-link-seat-layer--rail .dsh-link-seat-channel .dsh-link-brand-icon { display: none; }
.dsh-link-seat-layer--rail {
  flex: none;
  width: 36px;
  height: 36px;
  margin: 0;
}
.dsh-link-seat-layer--rail .dsh-link-seat {
  width: 36px;
  height: 36px;
  min-height: 36px;
  padding: 0;
  justify-content: center;
  border-radius: 50%;
}
.dsh-link-seat-layer--rail .dsh-link-seat-channels {
  margin: 0;
  justify-content: center;
}
.dsh-link-seat-layer--rail .dsh-link-seat-brand,
.dsh-link-seat-layer--rail .dsh-link-seat-channel-label { display: none; }
.dsh-link-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--dsh-link-muted);
}
.dsh-link-dot--ok { background: var(--dsh-link-success); }
.dsh-link-dot--warn { background: var(--dsh-link-warn); }
.dsh-link-dot--error { background: var(--dsh-link-danger); }
.dsh-link-dot--idle { background: var(--dsh-link-muted); }
.dsh-link-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(15, 17, 23, .42);
  backdrop-filter: blur(2px);
}
.dsh-link-card {
  width: 430px;
  max-width: calc(100vw - 32px);
  height: min(560px, 84vh);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--dsh-link-surface);
  color: var(--dsh-link-fg);
  border: 1px solid var(--dsh-link-border);
  border-radius: 16px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, .28);
  animation: dsh-link-in .16s ease-out;
}
@keyframes dsh-link-in {
  from { opacity: 0; transform: translateY(4px) scale(.99); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-link-card { animation: none; }
}
.dsh-link-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 12px;
}
.dsh-link-title { font-size: 15px; font-weight: 650; line-height: 20px; }
.dsh-link-sub { margin-top: 2px; color: var(--dsh-link-muted); font-size: 11px; line-height: 16px; }
.dsh-link-close {
  appearance: none;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsh-link-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.dsh-link-close:hover { background: var(--dsh-link-hover); color: var(--dsh-link-fg); }
.dsh-link-close:focus { outline: none; }
.dsh-link-close:focus-visible { outline: 2px solid var(--dsh-link-accent); outline-offset: 1px; }
.dsh-link-body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 18px 16px;
  overflow: auto;
}
.dsh-link-tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: var(--dsh-link-soft);
}
.dsh-link-tab {
  appearance: none;
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsh-link-muted);
  font-family: var(--dsh-link-font);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.dsh-link-tab:hover { color: var(--dsh-link-fg); }
.dsh-link-tab--active {
  background: var(--dsh-link-surface);
  color: var(--dsh-link-fg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .08);
}
.dsh-link-tab:focus { outline: none; }
.dsh-link-tab:focus-visible { outline: 2px solid var(--dsh-link-accent); outline-offset: -1px; }
.dsh-link-table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--dsh-link-border);
  border-radius: 12px;
  overflow: hidden;
}
.dsh-link-tr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-top: 1px solid var(--dsh-link-border);
}
.dsh-link-tr:first-child { border-top: 0; }
.dsh-link-td-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-link-td-title { font-size: 12.5px; font-weight: 600; line-height: 18px; }
.dsh-link-td-hint { color: var(--dsh-link-muted); font-size: 11px; line-height: 15px; }
.dsh-link-td-control { flex: 0 0 auto; display: flex; align-items: center; gap: 10px; }
.dsh-link-check {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--dsh-link-accent);
  cursor: pointer;
}
.dsh-link-check-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--dsh-link-fg);
  font-size: 12px;
  cursor: pointer;
}
.dsh-link-select {
  appearance: auto;
  height: 30px;
  padding: 0 8px;
}
.dsh-link-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  line-height: 20px;
}
.dsh-link-status-label { font-weight: 600; }
.dsh-link-status--ok { color: var(--dsh-link-success); }
.dsh-link-status--warn { color: var(--dsh-link-warn); }
.dsh-link-status--error { color: var(--dsh-link-danger); }
.dsh-link-status-detail { color: var(--dsh-link-muted); font-size: 12px; }
.dsh-link-card-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--dsh-link-border);
  border-radius: 12px;
}
.dsh-link-box-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--dsh-link-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .02em;
}
.dsh-link-qr-box {
  align-items: center;
  gap: 8px;
}
.dsh-link-qr {
  width: 188px;
  height: 188px;
  padding: 8px;
  background: #FFFFFF;
  border: 1px solid var(--dsh-link-border);
  border-radius: 10px;
}
.dsh-link-qr-hint { color: var(--dsh-link-muted); font-size: 11px; line-height: 16px; text-align: center; }
.dsh-link-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  line-height: 19px;
}
.dsh-link-label { color: var(--dsh-link-muted); flex: 0 0 auto; }
.dsh-link-value { text-align: right; word-break: break-word; }
.dsh-link-value--mono { font-family: var(--dsh-link-mono); font-size: 11.5px; }
.dsh-link-form { display: flex; flex-direction: column; gap: 10px; }
.dsh-link-field { display: flex; flex-direction: column; gap: 5px; }
.dsh-link-field-label { color: var(--dsh-link-muted); font-size: 11px; font-weight: 600; }
.dsh-link-input {
  appearance: none;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--dsh-link-border);
  border-radius: 8px;
  background: var(--dsh-link-surface);
  color: var(--dsh-link-fg);
  font-family: var(--dsh-link-font);
  font-size: 12.5px;
}
.dsh-link-input::placeholder { color: var(--dsh-link-muted); }
.dsh-link-input:focus {
  outline: none;
  border-color: var(--dsh-link-accent);
  box-shadow: 0 0 0 3px var(--dsh-link-accent-soft);
}
.dsh-link-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.dsh-link-btn {
  appearance: none;
  height: 30px;
  padding: 0 13px;
  border: 1px solid var(--dsh-link-border);
  border-radius: 8px;
  background: transparent;
  color: var(--dsh-link-fg);
  font-family: var(--dsh-link-font);
  font-size: 12px;
  cursor: pointer;
  transition: background-color .15s ease, border-color .15s ease;
}
.dsh-link-btn:hover { background: var(--dsh-link-hover); }
.dsh-link-btn:disabled { opacity: .55; cursor: default; }
.dsh-link-btn:focus { outline: none; }
.dsh-link-btn:focus-visible { outline: 2px solid var(--dsh-link-accent); outline-offset: 1px; }
.dsh-link-btn--primary {
  background: var(--dsh-link-accent);
  border-color: var(--dsh-link-accent);
  color: #FFFFFF;
}
.dsh-link-btn--primary:hover { background: var(--dsh-link-accent-strong); border-color: var(--dsh-link-accent-strong); }
.dsh-link-btn--warn {
  color: var(--dsh-link-warn);
  border-color: color-mix(in srgb, var(--dsh-link-warn) 40%, var(--dsh-link-border));
}
.dsh-link-note {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 17px;
  color: var(--dsh-link-muted);
  background: var(--dsh-link-soft);
}
.dsh-link-note--warn { color: var(--dsh-link-warn); background: color-mix(in srgb, var(--dsh-link-warn) 10%, transparent); }
.dsh-link-note--error { color: var(--dsh-link-danger); background: color-mix(in srgb, var(--dsh-link-danger) 10%, transparent); }
.dsh-link-note--ok { color: var(--dsh-link-success); background: color-mix(in srgb, var(--dsh-link-success) 10%, transparent); }
.dsh-link-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.dsh-link-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--dsh-link-soft);
  min-width: 0;
}
.dsh-link-stat-label {
  color: var(--dsh-link-muted);
  font-size: 10px;
  line-height: 14px;
}
.dsh-link-stat-value {
  color: var(--dsh-link-fg);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-link-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 18px;
  border-top: 1px solid var(--dsh-link-border);
}
.dsh-link-version { color: var(--dsh-link-muted); font-size: 11px; }
`

function ensureStyles(): any {
  let style = document.getElementById(STYLE_ID)
  if (style !== null && style !== undefined) return style
  style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  return style
}

window.__ModuleLoader__.load({
  id: PLUGIN_ID,
  factory: function (load: (id: string) => any) {
    const module = { exports: {} as any }
    const React = load('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

    function formatAge(timestamp: number | null): string {
      if (timestamp === null) return '无'
      const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000))
      if (seconds < 60) return `${seconds} 秒前`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return `${minutes} 分钟前`
      return `${Math.floor(minutes / 60)} 小时前`
    }

    function formatUptime(ms: number): string {
      const minutes = Math.floor(ms / 60000)
      if (minutes < 60) return `${minutes} 分钟`
      return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
    }

    function channelView(kind: 'weixin' | 'qq', value: any): { tone: string; label: string; detail: string } {
      if (value === undefined || value === null) return { tone: 'idle', label: '加载中', detail: '正在读取状态' }
      if (value.connected === true) return { tone: 'ok', label: '已连接', detail: value.detail ?? '运行中' }
      if (value.enabled === false) {
        return { tone: 'idle', label: '未启用', detail: kind === 'weixin' ? '微信通道已关闭' : 'QQ 通道已关闭' }
      }
      if (kind === 'weixin' && value.hasToken === false) {
        return { tone: 'warn', label: '待扫码', detail: '需要扫描二维码登录' }
      }
      if (kind === 'qq' && value.configured === false) {
        return { tone: 'warn', label: '待配置', detail: '缺少 AppID / AppSecret' }
      }
      return { tone: 'warn', label: '连接中', detail: value.detail ?? '等待连接' }
    }

    function dot(tone: string) {
      return h('span', { className: `dsh-link-dot dsh-link-dot--${tone}`, 'aria-hidden': 'true' })
    }

    function brandIcon(kind: 'wechat' | 'qq') {
      return h('svg', {
        className: `dsh-link-brand-icon dsh-link-brand-icon--${kind}`,
        viewBox: '0 0 24 24',
        width: 14,
        height: 14,
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('path', { key: 'p', d: kind === 'wechat' ? WECHAT_ICON : QQ_ICON, fill: 'currentColor' }))
    }

    function notifyIcon() {
      return h('svg', {
        className: 'dsh-link-brand-icon',
        viewBox: '0 0 24 24',
        width: 14,
        height: 14,
        'aria-hidden': 'true',
        focusable: 'false',
      }, [
        h('path', { key: 'b', d: 'M12 3a5 5 0 0 0-5 5v3.1L5.4 15h13.2L17 11.1V8a5 5 0 0 0-5-5Z', fill: 'currentColor' }),
        h('path', { key: 'c', d: 'M10 17.2a2 2 0 0 0 4 0Z', fill: 'currentColor' }),
      ])
    }

    function row(label: string, value: string, mono?: boolean) {
      return h('div', { className: 'dsh-link-row' }, [
        h('span', { key: 'l', className: 'dsh-link-label' }, label),
        h('span', { key: 'v', className: mono === true ? 'dsh-link-value dsh-link-value--mono' : 'dsh-link-value' }, value),
      ])
    }

    function statusLine(view: any) {
      const toneClass = view.tone === 'ok'
        ? 'dsh-link-status dsh-link-status--ok'
        : view.tone === 'warn'
          ? 'dsh-link-status dsh-link-status--warn'
          : view.tone === 'error'
            ? 'dsh-link-status dsh-link-status--error'
            : 'dsh-link-status'
      return h('div', { className: 'dsh-link-status' }, [
        dot(view.tone),
        h('span', { key: 'l', className: 'dsh-link-status-label' }, view.label),
        h('span', { key: 'd', className: 'dsh-link-status-detail' }, view.detail),
      ])
    }

    async function postJson(url: string, body: any): Promise<any> {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      let payload: any = {}
      try {
        payload = await response.json()
      } catch {
        payload = {}
      }
      if (!response.ok || payload?.ok === false) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`)
      }
      return payload
    }

    function useStatus(intervalMs: number) {
      const [status, setStatus] = useState(null)
      const [error, setError] = useState('')
      const [reload, setReload] = useState(0)

      useEffect(function () {
        let alive = true
        function fetchStatus() {
          fetch(STATUS_URL, { headers: { Accept: 'application/json' }, cache: 'no-store' })
            .then(function (response: any) {
              if (!response.ok) throw new Error(`HTTP ${response.status}`)
              return response.json()
            })
            .then(function (value: any) {
              if (!alive) return
              setStatus(value)
              setError('')
            })
            .catch(function (cause: any) {
              if (alive) setError(cause?.message ?? '无法读取状态')
            })
        }
        fetchStatus()
        const timer = window.setInterval(fetchStatus, intervalMs)
        return function () {
          alive = false
          window.clearInterval(timer)
        }
      }, [reload])

      return { status, error, reload: function () { setReload(function (value: number) { return value + 1 }) } }
    }

    function WeixinTab(props: { status: any; view: any; reload: () => void }) {
      const { status, view, reload } = props
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState(null)
      const qrKey = status?.qr?.updatedAt ?? 0
      const children: any[] = [statusLine(view)]

      if (status?.qr?.available === true) {
        children.push(h('div', { key: 'qr', className: 'dsh-link-card-box dsh-link-qr-box' }, [
          h('div', { key: 't', className: 'dsh-link-box-title' }, '二维码预览'),
          h('img', {
            key: 'img',
            className: 'dsh-link-qr',
            src: `${QR_URL}?v=${qrKey}`,
            alt: '微信登录二维码',
            width: 188,
            height: 188,
          }),
          h('div', { key: 'hint', className: 'dsh-link-qr-hint' }, status?.weixin?.hasToken === true
            ? '当前已登录；这里是本地缓存的二维码，可能已过期。重置后会生成新码。'
            : '用手机微信扫码；二维码过期会自动刷新。'),
        ]))
      }

      children.push(h('div', { key: 'rows', className: 'dsh-link-card-box' }, [
        h('div', { key: 't', className: 'dsh-link-box-title' }, '账号状态'),
        row('账号', status?.weixin?.account ? status.weixin.account : '未绑定', true),
        row('最后消息', formatAge(status?.weixin?.lastEventAt ?? null)),
      ]))

      children.push(h('div', { key: 'actions', className: 'dsh-link-actions' }, [
        h('button', {
          key: 'reset',
          type: 'button',
          className: 'dsh-link-btn dsh-link-btn--warn',
          disabled: busy,
          onClick: async function () {
            if (window.confirm('重置会清除当前微信登录态，需要重新扫码，确定继续？') !== true) return
            setBusy(true)
            setMessage(null)
            try {
              await postJson(WEIXIN_RESET_URL, {})
              setMessage({ tone: 'ok', text: '已重置，正在生成新二维码。' })
              reload()
            } catch (error: any) {
              setMessage({ tone: 'error', text: `重置失败：${error?.message ?? error}` })
            } finally {
              setBusy(false)
            }
          },
        }, '重置二维码'),
      ]))

      if (message !== null) {
        children.push(h('div', { key: 'msg', className: `dsh-link-note dsh-link-note--${message.tone}` }, message.text))
      }

      if (status?.weixin?.enabled === false) {
        children.push(h('div', { key: 'off', className: 'dsh-link-note' }, '微信通道未启用，重置后会重新启用。'))
      }

      return h('div', { className: 'dsh-link-form' }, children)
    }

    function QqTab(props: { status: any; view: any; reload: () => void }) {
      const { status, view, reload } = props
      const [appId, setAppId] = useState('')
      const [clientSecret, setClientSecret] = useState('')
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState(null)

      useEffect(function () {
        if (typeof status?.qq?.appId === 'string' && status.qq.appId !== '') setAppId(status.qq.appId)
      }, [status?.qq?.appId])

      const children: any[] = [statusLine(view)]

      children.push(h('div', { key: 'form', className: 'dsh-link-form' }, [
        h('div', { key: 'appid', className: 'dsh-link-field' }, [
          h('label', { key: 'l', className: 'dsh-link-field-label' }, 'AppID'),
          h('input', {
            key: 'i',
            className: 'dsh-link-input',
            value: appId,
            placeholder: '开放平台机器人 AppID',
            spellCheck: false,
            autoComplete: 'off',
            onChange: function (event: any) { setAppId(event.target.value) },
          }),
        ]),
        h('div', { key: 'secret', className: 'dsh-link-field' }, [
          h('label', { key: 'l', className: 'dsh-link-field-label' }, 'AppSecret'),
          h('input', {
            key: 'i',
            className: 'dsh-link-input',
            type: 'password',
            value: clientSecret,
            placeholder: status?.qq?.configured === true ? '已保存，留空表示不修改' : '开放平台机器人 AppSecret',
            autoComplete: 'off',
            onChange: function (event: any) { setClientSecret(event.target.value) },
          }),
        ]),
      ]))

      if (status?.qq?.configured === true) {
        children.push(h('div', { key: 'rows', className: 'dsh-link-card-box' }, [
          h('div', { key: 't', className: 'dsh-link-box-title' }, '当前配置'),
          row('AppID', status.qq.appId, true),
          row('环境', status.qq.sandbox === true ? '沙箱' : '正式'),
        ]))
      }

      children.push(h('div', { key: 'actions', className: 'dsh-link-actions' }, [
        h('button', {
          key: 'save',
          type: 'button',
          className: 'dsh-link-btn dsh-link-btn--primary',
          disabled: busy || appId.trim() === '',
          onClick: async function () {
            setBusy(true)
            setMessage(null)
            try {
              await postJson(QQ_CONFIG_URL, { appId: appId.trim(), clientSecret: clientSecret.trim() })
              setMessage({ tone: 'ok', text: '已保存，正在建立连接。' })
              setClientSecret('')
              reload()
            } catch (error: any) {
              setMessage({ tone: 'error', text: `保存失败：${error?.message ?? error}` })
            } finally {
              setBusy(false)
            }
          },
        }, '保存并连接'),
      ]))

      if (message !== null) {
        children.push(h('div', { key: 'msg', className: `dsh-link-note dsh-link-note--${message.tone}` }, message.text))
      }

      children.push(h('div', { key: 'hint', className: 'dsh-link-note' }, 'AppID/AppSecret 在 q.qq.com 的「开发设置」里获取；保存后会热重启 QQ 适配器。'))

      return h('div', { className: 'dsh-link-form' }, children)
    }

    function NotifyTab(props: { status: any; reload: () => void }) {
      const { status, reload } = props
      const [enabled, setEnabled] = useState(false)
      const [weixin, setWeixin] = useState(true)
      const [qq, setQq] = useState(false)
      const [progress, setProgress] = useState(true)
      const [completion, setCompletion] = useState(true)
      const [subagents, setSubagents] = useState(true)
      const [seconds, setSeconds] = useState(60)
      const [loaded, setLoaded] = useState(false)
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState(null)

      useEffect(function () {
        if (loaded) return
        const value = status?.notify
        if (value === undefined || value === null) return
        const channels: string[] = Array.isArray(value.channels) ? value.channels : []
        setEnabled(value.enabled === true)
        setWeixin(channels.indexOf('weixin') >= 0)
        setQq(channels.indexOf('qq') >= 0)
        setProgress(value.progress !== false)
        setCompletion(value.completion !== false)
        setSubagents(value.subagents !== false)
        setSeconds(Math.max(5, Math.round(Number(value.minIntervalMs ?? 60000) / 1000)))
        setLoaded(true)
      }, [status, loaded])

      const selected = [weixin ? 'weixin' : '', qq ? 'qq' : ''].filter(Boolean)
      const view = {
        tone: enabled ? 'ok' : 'idle',
        label: enabled ? '通知已开启' : '通知已关闭',
        detail: `${selected.length} 个渠道 · 已发送 ${status?.notify?.sent ?? 0} 条`,
      }

      function check(checked: boolean, onChange: () => void) {
        return h('input', {
          type: 'checkbox',
          className: 'dsh-link-check',
          checked,
          onChange,
        })
      }

      function settingRow(key: string, title: string, hint: string, control: any) {
        return h('div', { key, className: 'dsh-link-tr' }, [
          h('div', { key: 'l', className: 'dsh-link-td-label' }, [
            h('span', { key: 't', className: 'dsh-link-td-title' }, title),
            h('span', { key: 'h', className: 'dsh-link-td-hint' }, hint),
          ]),
          h('div', { key: 'c', className: 'dsh-link-td-control' }, control),
        ])
      }

      const children: any[] = [statusLine(view)]

      const lastError = status?.notify?.lastError
      if (typeof lastError === 'string' && lastError !== '') {
        const weixinFailed = lastError.indexOf('weixin') >= 0
        children.push(h('div', { key: 'last-error', className: 'dsh-link-note dsh-link-note--warn' }, weixinFailed
          ? `最近一次推送失败：${lastError}。微信的 context_token 有效期约 24 小时，但每个 token 只有约 10 条发送额度；额度用完或过期后需要对方再发一条消息换新 token。也可以先调大进度间隔或关闭微信的工具进度。`
          : `最近一次推送失败：${lastError}`))
      }

      children.push(h('div', { key: 'table', className: 'dsh-link-table' }, [
        settingRow('enabled', '自动通知', '总开关；关闭后不再推送任何进度/完成/子代理消息', check(enabled, function () { setEnabled(!enabled) })),
        settingRow('channels', '推送渠道', '每个渠道独立解析目标；单渠道失败不影响另一个', [
          h('label', { key: 'wx', className: 'dsh-link-check-label' }, [
            check(weixin, function () { setWeixin(!weixin) }),
            '微信',
          ]),
          h('label', { key: 'qq', className: 'dsh-link-check-label' }, [
            check(qq, function () { setQq(!qq) }),
            'QQ',
          ]),
        ]),
        settingRow('progress', '工具进度', '按下面的间隔节流，避免打满微信低频额度', check(progress, function () { setProgress(!progress) })),
        settingRow('completion', '完成通知', '每个回合结束推一条摘要', check(completion, function () { setCompletion(!completion) })),
        settingRow('subagents', '子代理通知', '首个开始推一条、整批完成推一条；父会话进度会带运行中数量', check(subagents, function () { setSubagents(!subagents) })),
        settingRow('interval', '进度间隔', '同一会话两次工具进度的最小间隔', h('select', {
          className: 'dsh-link-input dsh-link-select',
          value: String(seconds),
          onChange: function (event: any) { setSeconds(Number(event.target.value)) },
        }, [5, 10, 15, 30, 60, 120, 300, 600].map(function (value) {
          return h('option', { key: String(value), value: String(value) }, value < 60 ? `${value} 秒` : `${value / 60} 分钟`)
        }))),
      ]))

      children.push(h('div', { key: 'actions', className: 'dsh-link-actions' }, [
        h('button', {
          key: 'save',
          type: 'button',
          className: 'dsh-link-btn dsh-link-btn--primary',
          disabled: busy || selected.length === 0,
          onClick: async function () {
            setBusy(true)
            setMessage(null)
            try {
              await postJson(NOTIFY_CONFIG_URL, {
                enabled,
                channels: selected,
                progress,
                completion,
                subagents,
                minIntervalMs: seconds * 1000,
              })
              setMessage({ tone: 'ok', text: '通知设置已保存并立即生效。' })
              reload()
            } catch (error: any) {
              setMessage({ tone: 'error', text: `保存失败：${error?.message ?? error}` })
            } finally {
              setBusy(false)
            }
          },
        }, '保存设置'),
      ]))

      if (selected.length === 0) {
        children.push(h('div', { key: 'nochannel', className: 'dsh-link-note dsh-link-note--warn' }, '至少选择一个推送渠道才能保存。'))
      }
      if (seconds < 120 && selected.indexOf('weixin') >= 0) {
        children.push(h('div', { key: 'interval-warn', className: 'dsh-link-note dsh-link-note--warn' }, seconds < 30
          ? '5–15 秒的进度间隔非常频繁；微信每个 token 只有约 10 条额度，几轮就会耗尽。建议只在短任务或 QQ 渠道使用。'
          : '微信 iLink 低频限制明显，30 秒的进度间隔容易触发限流；建议调到 2 分钟以上。'))
      }
      if (message !== null) {
        children.push(h('div', { key: 'msg', className: `dsh-link-note dsh-link-note--${message.tone}` }, message.text))
      }
      children.push(h('div', { key: 'hint', className: 'dsh-link-note' }, '通知设置保存在本地状态文件；重启后继续生效。目标沿用已记录的已授权私聊对象，微信需要有效的 context_token。'))

      return h('div', { className: 'dsh-link-form' }, children)
    }

    function Panel(props: { onClose: () => void }) {
      const state = useStatus(5000)
      const status = state.status
      const [tab, setTab] = useState('weixin')
      const weixinView = channelView('weixin', status?.weixin)
      const qqView = channelView('qq', status?.qq)
      const notifyView = {
        tone: status?.notify?.enabled === true ? 'ok' : 'idle',
        label: status?.notify?.enabled === true ? '已开启' : '已关闭',
        detail: '',
      }
      const security = status?.security

      function tabButton(key: string, label: string, view: any) {
        return h('button', {
          key,
          type: 'button',
          className: tab === key ? 'dsh-link-tab dsh-link-tab--active' : 'dsh-link-tab',
          onClick: function () { setTab(key) },
        }, [
          key === 'notify' ? notifyIcon() : brandIcon(key === 'qq' ? 'qq' : 'wechat'),
          h('span', { key: 'l' }, label),
          dot(view.tone),
        ])
      }

      const content = tab === 'qq'
        ? h(QqTab, { key: 'qq', status, view: qqView, reload: state.reload })
        : tab === 'notify'
          ? h(NotifyTab, { key: 'notify', status, reload: state.reload })
          : h(WeixinTab, { key: 'weixin', status, view: weixinView, reload: state.reload })

      const meta: any[] = []
      if (security !== undefined) {
        const stats: Array<[string, string]> = [
          ['管理员', String(security.owners)],
          ['私聊', security.privateMode],
          ['群聊', security.groupMode],
          ['配对码', security.pairing ? '开启' : '关闭'],
          ['会话', String(status?.peers ?? 0)],
          ['运行', formatUptime(status?.uptimeMs ?? 0)],
        ]
        meta.push(h('div', { key: 'stats', className: 'dsh-link-stats' }, stats.map(function (entry) {
          return h('div', { key: entry[0], className: 'dsh-link-stat' }, [
            h('span', { key: 'l', className: 'dsh-link-stat-label' }, entry[0]),
            h('span', { key: 'v', className: 'dsh-link-stat-value', title: entry[1] }, entry[1]),
          ])
        })))
      }
      if (state.error !== '') {
        meta.push(h('div', { key: 'err', className: 'dsh-link-note dsh-link-note--error' }, `状态读取失败：${state.error}`))
      }

      return h('div', {
        className: 'dsh-link dsh-link-overlay',
        onClick: function (event: any) { if (event.target === event.currentTarget) props.onClose() },
      }, [
        h('div', {
          key: 'card',
          className: 'dsh-link-card',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': 'Link',
        }, [
          h('div', { key: 'head', className: 'dsh-link-head' }, [
            h('div', { key: 'main' }, [
              h('div', { key: 't', className: 'dsh-link-title' }, 'Link'),
              h('div', { key: 's', className: 'dsh-link-sub' }, '微信 · QQ 机器人'),
            ]),
            h('button', {
              key: 'close',
              type: 'button',
              className: 'dsh-link-close',
              'aria-label': '关闭',
              onClick: props.onClose,
            }, '×'),
          ]),
          h('div', { key: 'body', className: 'dsh-link-body' }, [
            h('div', { key: 'tabs', className: 'dsh-link-tabs' }, [
              tabButton('weixin', '微信', weixinView),
              tabButton('qq', 'QQ', qqView),
              tabButton('notify', '通知', notifyView),
            ]),
            content,
            ...meta,
          ]),
          h('div', { key: 'foot', className: 'dsh-link-foot' }, [
            h('span', { key: 'v', className: 'dsh-link-version' }, status === null ? '' : `Link v${status.version}`),
            h('button', {
              key: 'refresh',
              type: 'button',
              className: 'dsh-link-btn',
              onClick: state.reload,
            }, '刷新'),
          ]),
        ]),
      ])
    }

    function Seat(props: { wide?: boolean }) {
      const [open, setOpen] = useState(false)
      const { status } = useStatus(15000)
      const weixinView = channelView('weixin', status?.weixin)
      const qqView = channelView('qq', status?.qq)
      const rail = props?.wide === false

      useEffect(function () {
        if (!open) return undefined
        function onKey(event: any) { if (event.key === 'Escape') setOpen(false) }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [open])

      function channel(kind: 'wechat' | 'qq', name: string, view: any) {
        return h('span', {
          key: kind,
          className: 'dsh-link-seat-channel',
          title: `${name}：${view.label}`,
          'aria-label': `${name}：${view.label}`,
        }, [brandIcon(kind), dot(view.tone)])
      }

      return h('div', {
        className: rail ? 'dsh-link dsh-link-seat-layer dsh-link-seat-layer--rail' : 'dsh-link dsh-link-seat-layer',
      }, [
        h('button', {
          key: 'btn',
          type: 'button',
          className: 'dsh-link-seat',
          title: `Link：微信${weixinView.label}，QQ${qqView.label}`,
          'aria-label': `打开 Link ：微信${weixinView.label}，QQ${qqView.label}`,
          onClick: function () { setOpen(true) },
        }, [
          h('span', { key: 'brand', className: 'dsh-link-seat-brand' }, 'Link'),
          h('span', { key: 'channels', className: 'dsh-link-seat-channels' }, [
            channel('wechat', '微信', weixinView),
            channel('qq', 'QQ', qqView),
          ]),
        ]),
        open ? h(Panel, { key: 'panel', onClose: function () { setOpen(false) } }) : null,
      ])
    }

    module.exports.apply = function apply(ctx: any) {
      ensureStyles()
      ctx.slots.inject('sidebar.footer.action', function () {
        return ctx.slots.register(
          { name: 'sidebar.footer.action', id: PLUGIN_ID, order: 40, label: 'Link' },
          Seat,
        )
      })
    }
    module.exports.inject = ['slots']

    return module.exports
  },
})
})()

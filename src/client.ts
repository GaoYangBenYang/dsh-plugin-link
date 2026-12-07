/**
 * Claw 状态面板（浏览器半端）。
 *
 * 侧边栏底部只保留两个渠道指示灯（微信、QQ），文字省去；
 * 弹层按渠道分页：微信页提供二维码预览与重置，QQ 页提供 AppID/AppSecret 配置。
 * 全部代码包在 IIFE 内，避免与其它插件的 combo 脚本顶层声明冲突。
 */

declare const window: any
declare const document: any
declare const fetch: any

;(function () {
const PLUGIN_ID = 'dsh-plugin-claw'
const STATUS_URL = '/api/dsh-plugin-claw/status'
const QR_URL = '/api/dsh-plugin-claw/wechat-qr.svg'
const WEIXIN_RESET_URL = '/api/dsh-plugin-claw/weixin/reset'
const QQ_CONFIG_URL = '/api/dsh-plugin-claw/qq/config'
const STYLE_ID = 'dsh-plugin-claw-styles'

// simple-icons（CC0 1.0）的微信 / QQ 官方品牌路径，内嵌以避免外部资源请求。
const WECHAT_ICON = 'M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z'
const QQ_ICON = 'M21.395 15.035a40 40 0 0 0-.803-2.264l-1.079-2.695c.001-.032.014-.562.014-.836C19.526 4.632 17.351 0 12 0S4.474 4.632 4.474 9.241c0 .274.013.804.014.836l-1.08 2.695a39 39 0 0 0-.802 2.264c-1.021 3.283-.69 4.643-.438 4.673.54.065 2.103-2.472 2.103-2.472 0 1.469.756 3.387 2.394 4.771-.612.188-1.363.479-1.845.835-.434.32-.379.646-.301.778.343.578 5.883.369 7.482.189 1.6.18 7.14.389 7.483-.189.078-.132.132-.458-.301-.778-.483-.356-1.233-.646-1.846-.836 1.637-1.384 2.393-3.302 2.393-4.771 0 0 1.563 2.537 2.103 2.472.251-.03.581-1.39-.438-4.673'

const CSS = `
.claw {
  --claw-surface: #FFFFFF;
  --claw-fg: #1F2329;
  --claw-muted: #5B6472;
  --claw-border: #E4E6EB;
  --claw-accent: #4D6BFE;
  --claw-accent-strong: #3A4FD4;
  --claw-accent-soft: color-mix(in srgb, var(--claw-accent) 11%, transparent);
  --claw-success: #15803D;
  --claw-warn: #B45309;
  --claw-danger: #D0342C;
  --claw-hover: color-mix(in srgb, var(--claw-fg) 6%, transparent);
  --claw-soft: color-mix(in srgb, var(--claw-fg) 3.5%, transparent);
  --claw-font: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
  --claw-mono: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
  color-scheme: light;
  font-family: var(--claw-font);
  color: var(--claw-fg);
}
@media (prefers-color-scheme: dark) {
  .claw {
    --claw-surface: #272830;
    --claw-fg: #E8EAF0;
    --claw-muted: #9BA3B0;
    --claw-border: #373A43;
    --claw-accent: #6E86FF;
    --claw-accent-strong: #7E94FF;
    --claw-success: #3DD68C;
    --claw-warn: #FBBF24;
    --claw-danger: #F87171;
    color-scheme: dark;
  }
}
/* 与 deepseek-usage 相同的做法：让 footer 动作容器可换行，入口独占一整行。 */
div:has(> [data-slot='sidebar.footer.action']) { flex-wrap: wrap; }
.claw-seat-layer {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 0 100%;
  width: 100%;
  min-width: 0;
  height: 32px;
  margin: 0;
}
.claw-seat {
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
  color: var(--claw-fg);
  font-family: var(--claw-font);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color .15s ease;
}
.claw-seat:hover { background: var(--claw-hover); }
.claw-seat:active { background: var(--claw-soft); }
.claw-seat:focus { outline: none; }
.claw-seat:focus-visible { outline: 2px solid var(--claw-accent); outline-offset: -2px; }
.claw-seat-brand {
  flex: 0 0 auto;
  font-size: 13px;
  font-weight: 650;
  line-height: 1;
  color: var(--claw-fg);
  letter-spacing: .01em;
}
.claw-seat-channels {
  margin-left: auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.claw-seat-channel {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  line-height: 1;
  color: var(--claw-muted);
  white-space: nowrap;
}
.claw-brand-icon {
  width: 14px;
  height: 14px;
  display: block;
  flex: 0 0 auto;
}
.claw-brand-icon--wechat { color: #07C160; }
.claw-brand-icon--qq { color: #12B7F5; }
.claw-seat-layer--rail .claw-seat-channel .claw-brand-icon { display: none; }
.claw-seat-layer--rail {
  flex: none;
  width: 36px;
  height: 36px;
  margin: 0;
}
.claw-seat-layer--rail .claw-seat {
  width: 36px;
  height: 36px;
  min-height: 36px;
  padding: 0;
  justify-content: center;
  border-radius: 50%;
}
.claw-seat-layer--rail .claw-seat-channels {
  margin: 0;
  justify-content: center;
}
.claw-seat-layer--rail .claw-seat-brand,
.claw-seat-layer--rail .claw-seat-channel-label { display: none; }
.claw-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--claw-muted);
}
.claw-dot--ok { background: var(--claw-success); }
.claw-dot--warn { background: var(--claw-warn); }
.claw-dot--error { background: var(--claw-danger); }
.claw-dot--idle { background: var(--claw-muted); }
.claw-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(15, 17, 23, .42);
  backdrop-filter: blur(2px);
}
.claw-card {
  width: 430px;
  max-width: calc(100vw - 32px);
  height: min(560px, 84vh);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--claw-surface);
  color: var(--claw-fg);
  border: 1px solid var(--claw-border);
  border-radius: 16px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, .28);
  animation: claw-in .16s ease-out;
}
@keyframes claw-in {
  from { opacity: 0; transform: translateY(4px) scale(.99); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .claw-card { animation: none; }
}
.claw-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 12px;
}
.claw-title { font-size: 15px; font-weight: 650; line-height: 20px; }
.claw-sub { margin-top: 2px; color: var(--claw-muted); font-size: 11px; line-height: 16px; }
.claw-close {
  appearance: none;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--claw-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.claw-close:hover { background: var(--claw-hover); color: var(--claw-fg); }
.claw-close:focus { outline: none; }
.claw-close:focus-visible { outline: 2px solid var(--claw-accent); outline-offset: 1px; }
.claw-body {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 18px 16px;
  overflow: auto;
}
.claw-tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: var(--claw-soft);
}
.claw-tab {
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
  color: var(--claw-muted);
  font-family: var(--claw-font);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.claw-tab:hover { color: var(--claw-fg); }
.claw-tab--active {
  background: var(--claw-surface);
  color: var(--claw-fg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .08);
}
.claw-tab:focus { outline: none; }
.claw-tab:focus-visible { outline: 2px solid var(--claw-accent); outline-offset: -1px; }
.claw-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  line-height: 20px;
}
.claw-status-label { font-weight: 600; }
.claw-status--ok { color: var(--claw-success); }
.claw-status--warn { color: var(--claw-warn); }
.claw-status--error { color: var(--claw-danger); }
.claw-status-detail { color: var(--claw-muted); font-size: 12px; }
.claw-card-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--claw-border);
  border-radius: 12px;
}
.claw-box-title {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--claw-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .02em;
}
.claw-qr-box {
  align-items: center;
  gap: 8px;
}
.claw-qr {
  width: 188px;
  height: 188px;
  padding: 8px;
  background: #FFFFFF;
  border: 1px solid var(--claw-border);
  border-radius: 10px;
}
.claw-qr-hint { color: var(--claw-muted); font-size: 11px; line-height: 16px; text-align: center; }
.claw-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  line-height: 19px;
}
.claw-label { color: var(--claw-muted); flex: 0 0 auto; }
.claw-value { text-align: right; word-break: break-word; }
.claw-value--mono { font-family: var(--claw-mono); font-size: 11.5px; }
.claw-form { display: flex; flex-direction: column; gap: 10px; }
.claw-field { display: flex; flex-direction: column; gap: 5px; }
.claw-field-label { color: var(--claw-muted); font-size: 11px; font-weight: 600; }
.claw-input {
  appearance: none;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--claw-border);
  border-radius: 8px;
  background: var(--claw-surface);
  color: var(--claw-fg);
  font-family: var(--claw-font);
  font-size: 12.5px;
}
.claw-input::placeholder { color: var(--claw-muted); }
.claw-input:focus {
  outline: none;
  border-color: var(--claw-accent);
  box-shadow: 0 0 0 3px var(--claw-accent-soft);
}
.claw-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.claw-btn {
  appearance: none;
  height: 30px;
  padding: 0 13px;
  border: 1px solid var(--claw-border);
  border-radius: 8px;
  background: transparent;
  color: var(--claw-fg);
  font-family: var(--claw-font);
  font-size: 12px;
  cursor: pointer;
  transition: background-color .15s ease, border-color .15s ease;
}
.claw-btn:hover { background: var(--claw-hover); }
.claw-btn:disabled { opacity: .55; cursor: default; }
.claw-btn:focus { outline: none; }
.claw-btn:focus-visible { outline: 2px solid var(--claw-accent); outline-offset: 1px; }
.claw-btn--primary {
  background: var(--claw-accent);
  border-color: var(--claw-accent);
  color: #FFFFFF;
}
.claw-btn--primary:hover { background: var(--claw-accent-strong); border-color: var(--claw-accent-strong); }
.claw-btn--warn {
  color: var(--claw-warn);
  border-color: color-mix(in srgb, var(--claw-warn) 40%, var(--claw-border));
}
.claw-note {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 17px;
  color: var(--claw-muted);
  background: var(--claw-soft);
}
.claw-note--warn { color: var(--claw-warn); background: color-mix(in srgb, var(--claw-warn) 10%, transparent); }
.claw-note--error { color: var(--claw-danger); background: color-mix(in srgb, var(--claw-danger) 10%, transparent); }
.claw-note--ok { color: var(--claw-success); background: color-mix(in srgb, var(--claw-success) 10%, transparent); }
.claw-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.claw-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--claw-soft);
  min-width: 0;
}
.claw-stat-label {
  color: var(--claw-muted);
  font-size: 10px;
  line-height: 14px;
}
.claw-stat-value {
  color: var(--claw-fg);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.claw-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 18px;
  border-top: 1px solid var(--claw-border);
}
.claw-version { color: var(--claw-muted); font-size: 11px; }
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
      return h('span', { className: `claw-dot claw-dot--${tone}`, 'aria-hidden': 'true' })
    }

    function brandIcon(kind: 'wechat' | 'qq') {
      return h('svg', {
        className: `claw-brand-icon claw-brand-icon--${kind}`,
        viewBox: '0 0 24 24',
        width: 14,
        height: 14,
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('path', { key: 'p', d: kind === 'wechat' ? WECHAT_ICON : QQ_ICON, fill: 'currentColor' }))
    }

    function row(label: string, value: string, mono?: boolean) {
      return h('div', { className: 'claw-row' }, [
        h('span', { key: 'l', className: 'claw-label' }, label),
        h('span', { key: 'v', className: mono === true ? 'claw-value claw-value--mono' : 'claw-value' }, value),
      ])
    }

    function statusLine(view: any) {
      const toneClass = view.tone === 'ok'
        ? 'claw-status claw-status--ok'
        : view.tone === 'warn'
          ? 'claw-status claw-status--warn'
          : view.tone === 'error'
            ? 'claw-status claw-status--error'
            : 'claw-status'
      return h('div', { className: 'claw-status' }, [
        dot(view.tone),
        h('span', { key: 'l', className: 'claw-status-label' }, view.label),
        h('span', { key: 'd', className: 'claw-status-detail' }, view.detail),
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
        children.push(h('div', { key: 'qr', className: 'claw-card-box claw-qr-box' }, [
          h('div', { key: 't', className: 'claw-box-title' }, '二维码预览'),
          h('img', {
            key: 'img',
            className: 'claw-qr',
            src: `${QR_URL}?v=${qrKey}`,
            alt: '微信登录二维码',
            width: 188,
            height: 188,
          }),
          h('div', { key: 'hint', className: 'claw-qr-hint' }, status?.weixin?.hasToken === true
            ? '当前已登录；这里是本地缓存的二维码，可能已过期。重置后会生成新码。'
            : '用手机微信扫码；二维码过期会自动刷新。'),
        ]))
      }

      children.push(h('div', { key: 'rows', className: 'claw-card-box' }, [
        h('div', { key: 't', className: 'claw-box-title' }, '账号状态'),
        row('账号', status?.weixin?.account ? status.weixin.account : '未绑定', true),
        row('最后消息', formatAge(status?.weixin?.lastEventAt ?? null)),
      ]))

      children.push(h('div', { key: 'actions', className: 'claw-actions' }, [
        h('button', {
          key: 'reset',
          type: 'button',
          className: 'claw-btn claw-btn--warn',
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
        children.push(h('div', { key: 'msg', className: `claw-note claw-note--${message.tone}` }, message.text))
      }

      if (status?.weixin?.enabled === false) {
        children.push(h('div', { key: 'off', className: 'claw-note' }, '微信通道未启用，重置后会重新启用。'))
      }

      return h('div', { className: 'claw-form' }, children)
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

      children.push(h('div', { key: 'form', className: 'claw-form' }, [
        h('div', { key: 'appid', className: 'claw-field' }, [
          h('label', { key: 'l', className: 'claw-field-label' }, 'AppID'),
          h('input', {
            key: 'i',
            className: 'claw-input',
            value: appId,
            placeholder: '开放平台机器人 AppID',
            spellCheck: false,
            autoComplete: 'off',
            onChange: function (event: any) { setAppId(event.target.value) },
          }),
        ]),
        h('div', { key: 'secret', className: 'claw-field' }, [
          h('label', { key: 'l', className: 'claw-field-label' }, 'AppSecret'),
          h('input', {
            key: 'i',
            className: 'claw-input',
            type: 'password',
            value: clientSecret,
            placeholder: status?.qq?.configured === true ? '已保存，留空表示不修改' : '开放平台机器人 AppSecret',
            autoComplete: 'off',
            onChange: function (event: any) { setClientSecret(event.target.value) },
          }),
        ]),
      ]))

      if (status?.qq?.configured === true) {
        children.push(h('div', { key: 'rows', className: 'claw-card-box' }, [
          h('div', { key: 't', className: 'claw-box-title' }, '当前配置'),
          row('AppID', status.qq.appId, true),
          row('环境', status.qq.sandbox === true ? '沙箱' : '正式'),
        ]))
      }

      children.push(h('div', { key: 'actions', className: 'claw-actions' }, [
        h('button', {
          key: 'save',
          type: 'button',
          className: 'claw-btn claw-btn--primary',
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
        children.push(h('div', { key: 'msg', className: `claw-note claw-note--${message.tone}` }, message.text))
      }

      children.push(h('div', { key: 'hint', className: 'claw-note' }, 'AppID/AppSecret 在 q.qq.com 的「开发设置」里获取；保存后会热重启 QQ 适配器。'))

      return h('div', { className: 'claw-form' }, children)
    }

    function Panel(props: { onClose: () => void }) {
      const state = useStatus(5000)
      const status = state.status
      const [tab, setTab] = useState('weixin')
      const weixinView = channelView('weixin', status?.weixin)
      const qqView = channelView('qq', status?.qq)
      const security = status?.security

      function tabButton(key: string, label: string, view: any) {
        return h('button', {
          key,
          type: 'button',
          className: tab === key ? 'claw-tab claw-tab--active' : 'claw-tab',
          onClick: function () { setTab(key) },
        }, [
          brandIcon(key === 'qq' ? 'qq' : 'wechat'),
          h('span', { key: 'l' }, label),
          dot(view.tone),
        ])
      }

      const content = tab === 'qq'
        ? h(QqTab, { key: 'qq', status, view: qqView, reload: state.reload })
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
        meta.push(h('div', { key: 'stats', className: 'claw-stats' }, stats.map(function (entry) {
          return h('div', { key: entry[0], className: 'claw-stat' }, [
            h('span', { key: 'l', className: 'claw-stat-label' }, entry[0]),
            h('span', { key: 'v', className: 'claw-stat-value', title: entry[1] }, entry[1]),
          ])
        })))
      }
      if (state.error !== '') {
        meta.push(h('div', { key: 'err', className: 'claw-note claw-note--error' }, `状态读取失败：${state.error}`))
      }

      return h('div', {
        className: 'claw claw-overlay',
        onClick: function (event: any) { if (event.target === event.currentTarget) props.onClose() },
      }, [
        h('div', {
          key: 'card',
          className: 'claw-card',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': 'Claw 渠道桥',
        }, [
          h('div', { key: 'head', className: 'claw-head' }, [
            h('div', { key: 'main' }, [
              h('div', { key: 't', className: 'claw-title' }, 'Claw 渠道桥'),
              h('div', { key: 's', className: 'claw-sub' }, '微信 iLink · QQ 官方机器人'),
            ]),
            h('button', {
              key: 'close',
              type: 'button',
              className: 'claw-close',
              'aria-label': '关闭',
              onClick: props.onClose,
            }, '×'),
          ]),
          h('div', { key: 'body', className: 'claw-body' }, [
            h('div', { key: 'tabs', className: 'claw-tabs' }, [
              tabButton('weixin', '微信', weixinView),
              tabButton('qq', 'QQ', qqView),
            ]),
            content,
            ...meta,
          ]),
          h('div', { key: 'foot', className: 'claw-foot' }, [
            h('span', { key: 'v', className: 'claw-version' }, status === null ? '' : `Claw v${status.version}`),
            h('button', {
              key: 'refresh',
              type: 'button',
              className: 'claw-btn',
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
          className: 'claw-seat-channel',
          title: `${name}：${view.label}`,
          'aria-label': `${name}：${view.label}`,
        }, [brandIcon(kind), dot(view.tone)])
      }

      return h('div', {
        className: rail ? 'claw claw-seat-layer claw-seat-layer--rail' : 'claw claw-seat-layer',
      }, [
        h('button', {
          key: 'btn',
          type: 'button',
          className: 'claw-seat',
          title: `Claw：微信${weixinView.label}，QQ${qqView.label}`,
          'aria-label': `打开 Claw 渠道桥：微信${weixinView.label}，QQ${qqView.label}`,
          onClick: function () { setOpen(true) },
        }, [
          h('span', { key: 'brand', className: 'claw-seat-brand' }, 'Claw'),
          h('span', { key: 'channels', className: 'claw-seat-channels' }, [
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
          { name: 'sidebar.footer.action', id: PLUGIN_ID, order: 40, label: 'Claw' },
          Seat,
        )
      })
    }
    module.exports.inject = ['slots']

    return module.exports
  },
})
})()

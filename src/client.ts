/**
 * Claw 状态面板（浏览器半端）。
 *
 * 以 DSH 的 __ModuleLoader__ 惰性工厂注册：侧边栏底部一个 Claw 入口，点击弹出面板，
 * 轮询 Host 的只读状态接口，展示微信二维码 / 连接状态 / QQ 配置。
 * 样式参考 deepseek-usage：浅/深色令牌 + 卡片分区，按钮自绘焦点环，避免原生黑框。
 */

declare const window: any
declare const document: any
declare const fetch: any

// DSH 会把多个插件的 bundle 拼进同一个 combo 脚本，顶层 `const` 会互相冲突；
// 所有运行代码都收在这个 IIFE 里，只留下 load() 的注册副作用。
;(function () {
const PLUGIN_ID = 'dsh-plugin-claw'
const STATUS_URL = '/api/dsh-plugin-claw/status'
const QR_URL = '/api/dsh-plugin-claw/wechat-qr.svg'

const STYLE_ID = 'dsh-plugin-claw-styles'

const CSS = `
.claw {
  --claw-bg: #F5F6F8;
  --claw-surface: #FFFFFF;
  --claw-fg: #1F2329;
  --claw-muted: #5B6472;
  --claw-border: #E4E6EB;
  --claw-accent: #4D6BFE;
  --claw-accent-soft: color-mix(in srgb, var(--claw-accent) 10%, transparent);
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
    --claw-bg: #1D1E24;
    --claw-surface: #272830;
    --claw-fg: #E8EAF0;
    --claw-muted: #9BA3B0;
    --claw-border: #373A43;
    --claw-accent: #6E86FF;
    --claw-success: #3DD68C;
    --claw-warn: #FBBF24;
    --claw-danger: #F87171;
    color-scheme: dark;
  }
}
.claw-seat {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 38px;
  padding: 6px 8px;
  border: 0;
  border-radius: 10px;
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
.claw-seat:focus-visible {
  outline: 2px solid var(--claw-accent);
  outline-offset: 1px;
}
.claw-seat--rail { justify-content: center; padding-left: 0; padding-right: 0; }
.claw-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--claw-muted);
}
.claw-dot--ok { background: var(--claw-success); }
.claw-dot--warn { background: var(--claw-warn); }
.claw-dot--idle { background: var(--claw-muted); }
.claw-seat-label { font-weight: 550; letter-spacing: .01em; }
.claw-seat-hint {
  margin-left: auto;
  color: var(--claw-muted);
  font-size: 11px;
  white-space: nowrap;
}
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
  width: 440px;
  max-width: calc(100vw - 32px);
  max-height: 82vh;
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
  padding: 16px 18px 14px;
  border-bottom: 1px solid var(--claw-border);
}
.claw-title {
  font-size: 15px;
  font-weight: 650;
  line-height: 20px;
}
.claw-sub {
  margin-top: 2px;
  color: var(--claw-muted);
  font-size: 12px;
  line-height: 16px;
}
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
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  overflow: auto;
}
.claw-section {
  border: 1px solid var(--claw-border);
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--claw-surface);
}
.claw-section-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.claw-section-title {
  font-size: 13px;
  font-weight: 600;
}
.claw-chip {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 16px;
  color: var(--claw-muted);
  background: var(--claw-soft);
}
.claw-chip--ok { color: var(--claw-success); background: color-mix(in srgb, var(--claw-success) 12%, transparent); }
.claw-chip--warn { color: var(--claw-warn); background: color-mix(in srgb, var(--claw-warn) 14%, transparent); }
.claw-chip--error { color: var(--claw-danger); background: color-mix(in srgb, var(--claw-danger) 12%, transparent); }
.claw-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  line-height: 20px;
}
.claw-label { color: var(--claw-muted); flex: 0 0 auto; }
.claw-value { text-align: right; word-break: break-word; }
.claw-value--mono { font-family: var(--claw-mono); font-size: 12px; }
.claw-note {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 18px;
  color: var(--claw-muted);
  background: var(--claw-soft);
}
.claw-note--warn { color: var(--claw-warn); background: color-mix(in srgb, var(--claw-warn) 10%, transparent); }
.claw-note--error { color: var(--claw-danger); background: color-mix(in srgb, var(--claw-danger) 10%, transparent); }
.claw-qr-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-top: 4px;
}
.claw-qr {
  width: 200px;
  height: 200px;
  padding: 8px;
  background: #FFFFFF;
  border: 1px solid var(--claw-border);
  border-radius: 12px;
}
.claw-qr-hint { color: var(--claw-muted); font-size: 11px; line-height: 16px; text-align: center; }
.claw-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--claw-border);
}
.claw-version { color: var(--claw-muted); font-size: 11px; }
.claw-btn {
  appearance: none;
  height: 30px;
  padding: 0 14px;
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
.claw-btn:focus { outline: none; }
.claw-btn:focus-visible { outline: 2px solid var(--claw-accent); outline-offset: 1px; }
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
      return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
    }

    function statusOf(value: any): { tone: string; chip: string } {
      if (value === undefined) return { tone: 'idle', chip: '加载中' }
      if (value.connected === true) return { tone: 'ok', chip: '已连接' }
      if (value.enabled === false) return { tone: 'idle', chip: '未启用' }
      if (value.hasToken === false) return { tone: 'warn', chip: '待扫码' }
      if (value.configured === false) return { tone: 'warn', chip: '待配置' }
      return { tone: 'warn', chip: '未连接' }
    }

    function dot(tone: string) {
      return h('span', { className: `claw-dot claw-dot--${tone}`, 'aria-hidden': 'true' })
    }

    function row(label: string, value: string, mono?: boolean) {
      return h('div', { className: 'claw-row' }, [
        h('span', { key: 'l', className: 'claw-label' }, label),
        h('span', { key: 'v', className: mono === true ? 'claw-value claw-value--mono' : 'claw-value' }, value),
      ])
    }

    function section(title: string, tone: string, chip: string, children: any[]) {
      return h('div', { className: 'claw-section' }, [
        h('div', { key: 'head', className: 'claw-section-head' }, [
          dot(tone),
          h('span', { key: 't', className: 'claw-section-title' }, title),
          h('span', { key: 'c', className: `claw-chip claw-chip--${tone}` }, chip),
        ]),
        ...children,
      ])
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

    function Panel(props: { onClose: () => void }) {
      const state = useStatus(5000)
      const status = state.status
      const weixin = status?.weixin
      const qq = status?.qq
      const security = status?.security
      const weixinStatus = statusOf(weixin)
      const qqStatus = statusOf(qq)
      const qrKey = status?.qr?.updatedAt ?? 0

      const body: any[] = []
      body.push(h('div', { key: 'head', className: 'claw-head' }, [
        h('div', { key: 'main' }, [
          h('div', { key: 't', className: 'claw-title' }, 'Claw 渠道桥'),
          h('div', { key: 's', className: 'claw-sub' }, '微信 iLink 与 QQ 官方机器人'),
        ]),
        h('button', {
          key: 'close',
          type: 'button',
          className: 'claw-close',
          'aria-label': '关闭',
          onClick: props.onClose,
        }, '×'),
      ]))

      if (state.error !== '') {
        body.push(h('div', { key: 'err', className: 'claw-note claw-note--error' }, `状态读取失败：${state.error}`))
      }

      const weixinChildren: any[] = [
        row('账号', weixin?.account !== undefined && weixin.account !== '' ? weixin.account : '未绑定'),
        row('最后消息', formatAge(weixin?.lastEventAt ?? null)),
      ]
      if (weixin?.enabled === false) {
        weixinChildren.push(h('div', { key: 'off', className: 'claw-note' }, '未启用：在插件配置中设置 weixin.enabled = true。'))
      } else if (weixin !== undefined && weixin.hasToken === false && status?.qr?.available === true) {
        weixinChildren.push(h('div', { key: 'qr', className: 'claw-qr-wrap' }, [
          h('img', {
            key: 'img',
            className: 'claw-qr',
            src: `${QR_URL}?v=${qrKey}`,
            alt: '微信登录二维码',
            width: 200,
            height: 200,
          }),
          h('div', { key: 'hint', className: 'claw-qr-hint' }, '用手机微信扫码；二维码过期会自动刷新。'),
        ]))
      } else if (weixin !== undefined && weixin.hasToken === true) {
        weixinChildren.push(h('div', { key: 'ok', className: 'claw-note' }, `轮询状态：${weixin.detail ?? '运行中'}`))
      }
      body.push(section('微信', weixinStatus.tone, weixinStatus.chip, weixinChildren))

      const qqChildren: any[] = [
        row('AppID', qq?.appId ? qq.appId : '未配置', true),
        row('环境', qq?.sandbox === true ? '沙箱' : '正式'),
      ]
      if (qq?.enabled !== true) {
        qqChildren.push(h('div', { key: 'off', className: 'claw-note' }, '未启用：在插件配置中设置 qq.enabled = true，并填写 appId / clientSecret。'))
      } else if (qq?.configured === false) {
        qqChildren.push(h('div', { key: 'miss', className: 'claw-note claw-note--warn' }, '缺少 AppID 或 AppSecret。'))
      } else {
        qqChildren.push(h('div', { key: 'detail', className: 'claw-note' }, `连接状态：${qq.detail ?? '运行中'}`))
      }
      body.push(section('QQ 官方机器人', qqStatus.tone, qqStatus.chip, qqChildren))

      if (security !== undefined) {
        body.push(section('权限与规模', 'idle', `${status?.peers ?? 0} 个会话`, [
          row('管理员', `${security.owners} 人`),
          row('私聊模式', security.privateMode),
          row('群聊模式', security.groupMode),
          row('配对码', security.pairing ? '允许' : '关闭'),
          row('运行时长', status === null ? '—' : formatUptime(status.uptimeMs ?? 0)),
        ]))
      }

      body.push(h('div', { key: 'foot', className: 'claw-foot' }, [
        h('span', { key: 'v', className: 'claw-version' }, status === null ? '' : `v${status.version}`),
        h('button', {
          key: 'refresh',
          type: 'button',
          className: 'claw-btn',
          onClick: state.reload,
        }, '刷新'),
      ]))

      return h('div', {
        className: 'claw claw-overlay',
        onClick: function (event: any) { if (event.target === event.currentTarget) props.onClose() },
      }, [
        h('div', {
          key: 'card',
          className: 'claw-card',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': 'Claw 渠道桥状态',
        }, body),
      ])
    }

    function Seat(props: { wide?: boolean }) {
      const [open, setOpen] = useState(false)
      const { status } = useStatus(15000)
      const weixin = status?.weixin
      const qq = status?.qq
      const tone = weixin?.connected === true || qq?.connected === true
        ? 'ok'
        : weixin?.enabled === false && qq?.enabled === false
          ? 'idle'
          : 'warn'

      useEffect(function () {
        if (!open) return undefined
        function onKey(event: any) { if (event.key === 'Escape') setOpen(false) }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [open])

      return h('div', { className: 'claw', style: { width: '100%' } }, [
        h('button', {
          key: 'btn',
          type: 'button',
          className: props?.wide === false ? 'claw-seat claw-seat--rail' : 'claw-seat',
          title: 'Claw 渠道桥',
          'aria-label': '打开 Claw 渠道桥状态',
          onClick: function () { setOpen(true) },
        }, [
          dot(tone),
          props?.wide === false ? null : h('span', { key: 'label', className: 'claw-seat-label' }, 'Claw'),
          props?.wide === false ? null : h('span', { key: 'hint', className: 'claw-seat-hint' }, '微信 / QQ'),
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

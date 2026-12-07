/**
 * Claw 状态面板（浏览器半端）。
 *
 * 侧边栏底部入口按渠道分别显示状态；弹层用「概览卡片 + 详情 + 权限胶囊」布局。
 * 配色参考 deepseek-usage 的浅/深色令牌，按钮自绘焦点环，避免原生黑框。
 * 注意：全部代码包在 IIFE 内，避免与其它插件的 combo 脚本顶层声明冲突。
 */

declare const window: any
declare const document: any
declare const fetch: any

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
  display: block;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--claw-fg);
  font-family: var(--claw-font);
  text-align: left;
  cursor: pointer;
  transition: background-color .15s ease;
}
.claw-seat:hover { background: var(--claw-hover); }
.claw-seat:active { background: var(--claw-soft); }
.claw-seat:focus { outline: none; }
.claw-seat:focus-visible { outline: 2px solid var(--claw-accent); outline-offset: 1px; }
.claw-seat--rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 0;
}
.claw-seat-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 650;
  letter-spacing: .01em;
  line-height: 16px;
}
.claw-seat-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: 11px;
  line-height: 15px;
}
.claw-seat-name { flex: 1 1 auto; color: var(--claw-muted); }
.claw-seat-state { flex: 0 0 auto; color: var(--claw-muted); }
.claw-seat-state--ok { color: var(--claw-success); }
.claw-seat-state--warn { color: var(--claw-warn); }
.claw-seat--rail .claw-seat-head,
.claw-seat--rail .claw-seat-name,
.claw-seat--rail .claw-seat-state { display: none; }
.claw-seat--rail .claw-seat-row { margin: 0; }
.claw-dot {
  width: 7px;
  height: 7px;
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
  width: 460px;
  max-width: calc(100vw - 32px);
  max-height: 84vh;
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
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 16px;
  overflow: auto;
}
.claw-tiles {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.claw-tile {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 11px 12px;
  border: 1px solid var(--claw-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--claw-fg) 2%, transparent);
}
.claw-tile-top { display: flex; align-items: center; gap: 8px; }
.claw-avatar {
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: var(--claw-accent-soft);
  color: var(--claw-accent);
  font-size: 11px;
  font-weight: 700;
}
.claw-tile-name { font-size: 13px; font-weight: 600; }
.claw-tile-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--claw-muted);
}
.claw-tile-status--ok { color: var(--claw-success); }
.claw-tile-status--warn { color: var(--claw-warn); }
.claw-tile-status--error { color: var(--claw-danger); }
.claw-tile-sub { color: var(--claw-muted); font-size: 11px; line-height: 15px; }
.claw-detail {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 11px 14px;
  border: 1px solid var(--claw-border);
  border-radius: 12px;
}
.claw-detail-head {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--claw-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .02em;
}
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
.claw-note {
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 17px;
  color: var(--claw-muted);
  background: var(--claw-soft);
}
.claw-note--warn { color: var(--claw-warn); background: color-mix(in srgb, var(--claw-warn) 10%, transparent); }
.claw-note--error { color: var(--claw-danger); background: color-mix(in srgb, var(--claw-danger) 10%, transparent); }
.claw-qr-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--claw-border);
  border-radius: 12px;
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
.claw-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.claw-chip {
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 16px;
  color: var(--claw-muted);
  background: var(--claw-soft);
  white-space: nowrap;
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
.claw-btn {
  appearance: none;
  height: 28px;
  padding: 0 13px;
  border: 1px solid var(--claw-border);
  border-radius: 8px;
  background: transparent;
  color: var(--claw-fg);
  font-family: var(--claw-font);
  font-size: 12px;
  cursor: pointer;
  transition: background-color .15s ease;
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
      return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
    }

    /** 渠道展示模型：tone 控制颜色，label 是短状态，detail 是一句说明。 */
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

    function row(label: string, value: string, mono?: boolean) {
      return h('div', { className: 'claw-row' }, [
        h('span', { key: 'l', className: 'claw-label' }, label),
        h('span', { key: 'v', className: mono === true ? 'claw-value claw-value--mono' : 'claw-value' }, value),
      ])
    }

    function chip(label: string) {
      return h('span', { key: label, className: 'claw-chip' }, label)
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
      const weixinView = channelView('weixin', weixin)
      const qqView = channelView('qq', qq)
      const qrKey = status?.qr?.updatedAt ?? 0

      const body: any[] = []

      body.push(h('div', { key: 'tiles', className: 'claw-tiles' }, [
        h('div', { key: 'weixin', className: 'claw-tile' }, [
          h('div', { key: 'top', className: 'claw-tile-top' }, [
            h('span', { key: 'avatar', className: 'claw-avatar' }, '微'),
            h('span', { key: 'name', className: 'claw-tile-name' }, '微信'),
          ]),
          h('div', { key: 'state', className: `claw-tile-status claw-tile-status--${weixinView.tone}` }, [
            dot(weixinView.tone),
            h('span', { key: 'label' }, weixinView.label),
          ]),
          h('div', { key: 'sub', className: 'claw-tile-sub' }, weixinView.detail),
        ]),
        h('div', { key: 'qq', className: 'claw-tile' }, [
          h('div', { key: 'top', className: 'claw-tile-top' }, [
            h('span', { key: 'avatar', className: 'claw-avatar' }, 'Q'),
            h('span', { key: 'name', className: 'claw-tile-name' }, 'QQ'),
          ]),
          h('div', { key: 'state', className: `claw-tile-status claw-tile-status--${qqView.tone}` }, [
            dot(qqView.tone),
            h('span', { key: 'label' }, qqView.label),
          ]),
          h('div', { key: 'sub', className: 'claw-tile-sub' }, qqView.detail),
        ]),
      ]))

      if (state.error !== '') {
        body.push(h('div', { key: 'err', className: 'claw-note claw-note--error' }, `状态读取失败：${state.error}`))
      }

      if (weixin !== undefined && weixin.enabled === true && weixin.hasToken === false && status?.qr?.available === true) {
        body.push(h('div', { key: 'qr', className: 'claw-qr-card' }, [
          h('img', {
            key: 'img',
            className: 'claw-qr',
            src: `${QR_URL}?v=${qrKey}`,
            alt: '微信登录二维码',
            width: 188,
            height: 188,
          }),
          h('div', { key: 'hint', className: 'claw-qr-hint' }, '用手机微信扫码；二维码过期会自动刷新。'),
        ]))
      }

      if (weixin !== undefined && weixin.hasToken === true) {
        body.push(h('div', { key: 'weixin', className: 'claw-detail' }, [
          h('div', { key: 'head', className: 'claw-detail-head' }, [dot(weixinView.tone), h('span', { key: 't' }, '微信详情')]),
          row('账号', weixin.account !== undefined && weixin.account !== '' ? weixin.account : '未绑定', true),
          row('最后消息', formatAge(weixin.lastEventAt ?? null)),
        ]))
      }

      if (qq !== undefined && qq.enabled === true) {
        const children: any[] = [
          h('div', { key: 'head', className: 'claw-detail-head' }, [dot(qqView.tone), h('span', { key: 't' }, 'QQ 详情')]),
          row('AppID', qq.appId ? qq.appId : '未配置', true),
          row('环境', qq.sandbox === true ? '沙箱' : '正式'),
        ]
        if (qq.configured === false) {
          children.push(h('div', { key: 'miss', className: 'claw-note claw-note--warn' }, '缺少 AppID 或 AppSecret，请在插件配置中补齐。'))
        }
        body.push(h('div', { key: 'qq-detail', className: 'claw-detail' }, children))
      }

      if (security !== undefined) {
        body.push(h('div', { key: 'meta', className: 'claw-meta' }, [
          chip(`管理员 ${security.owners}`),
          chip(`私聊 ${security.privateMode}`),
          chip(`群聊 ${security.groupMode}`),
          chip(security.pairing ? '配对码开启' : '配对码关闭'),
          chip(`${status?.peers ?? 0} 个会话`),
          chip(`运行 ${formatUptime(status?.uptimeMs ?? 0)}`),
        ]))
      }

      const foot = h('div', { key: 'foot', className: 'claw-foot' }, [
        h('span', { key: 'v', className: 'claw-version' }, status === null ? '' : `Claw v${status.version}`),
        h('button', {
          key: 'refresh',
          type: 'button',
          className: 'claw-btn',
          onClick: state.reload,
        }, '刷新'),
      ])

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
          h('div', { key: 'body', className: 'claw-body' }, body),
          foot,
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

      function channelRow(name: string, view: any) {
        const stateClass = view.tone === 'ok'
          ? 'claw-seat-state claw-seat-state--ok'
          : view.tone === 'warn' || view.tone === 'error'
            ? 'claw-seat-state claw-seat-state--warn'
            : 'claw-seat-state'
        return h('div', { key: name, className: 'claw-seat-row' }, [
          dot(view.tone),
          h('span', { key: 'n', className: 'claw-seat-name' }, name),
          h('span', { key: 's', className: stateClass }, view.label),
        ])
      }

      const railChildren = [dot(weixinView.tone), dot(qqView.tone)]
      const wideChildren = [
        h('div', { key: 'head', className: 'claw-seat-head' }, [
          h('span', { key: 'label' }, 'Claw'),
        ]),
        channelRow('微信', weixinView),
        channelRow('QQ', qqView),
      ]

      return h('div', { className: 'claw', style: { width: '100%' } }, [
        h('button', {
          key: 'btn',
          type: 'button',
          className: rail ? 'claw-seat claw-seat--rail' : 'claw-seat',
          title: `Claw：微信${weixinView.label}，QQ${qqView.label}`,
          'aria-label': `打开 Claw 渠道桥状态：微信${weixinView.label}，QQ${qqView.label}`,
          onClick: function () { setOpen(true) },
        }, rail ? railChildren : wideChildren),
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

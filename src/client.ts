/**
 * Claw 状态面板（浏览器半端）。
 *
 * 以 DSH 的 __ModuleLoader__ 惰性工厂注册：在侧边栏底部加一个 Claw 入口，
 * 点击后弹出面板，轮询 Host 的只读状态接口并展示微信二维码 / QQ 配置情况。
 */

declare const window: any
declare const document: any
declare const fetch: any

const PLUGIN_ID = 'dsh-plugin-claw'
const STATUS_URL = '/api/dsh-plugin-claw/status'
const QR_URL = '/api/dsh-plugin-claw/wechat-qr.svg'

window.__ModuleLoader__.load({
  id: PLUGIN_ID,
  factory: function (load: (id: string) => any) {
    const module = { exports: {} as any }
    const React = load('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect

    const COLORS = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      muted: 'var(--dsw-alias-label-secondary, #6b7280)',
      border: 'var(--dsw-alias-border-l1, rgba(127,127,127,.24))',
      surface: 'var(--dsw-alias-bg-overlay, #fff)',
      brand: 'var(--dsw-alias-brand-primary, #4f46e5)',
      ok: 'var(--dsw-alias-state-success-primary, #16a34a)',
      warn: 'var(--dsw-alias-state-warn-primary, #d97706)',
      idle: 'var(--dsw-alias-state-idle-primary, #9ca3af)',
      error: 'var(--dsw-alias-state-error-primary, #dc2626)',
    }

    function dot(color: string) {
      return h('span', {
        style: {
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: color,
          display: 'inline-block',
          flex: '0 0 auto',
        },
      })
    }

    function line(label: string, value: string, color?: string) {
      return h('div', {
        style: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13, lineHeight: '20px' },
      }, [
        h('span', { key: 'l', style: { color: COLORS.muted, minWidth: 56 } }, label),
        h('span', { key: 'v', style: { color: color ?? COLORS.text, wordBreak: 'break-word' } }, value),
      ])
    }

    function section(title: string, children: any[]) {
      return h('div', {
        style: {
          border: `1px solid ${COLORS.border}`,
          borderRadius: 12,
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        },
      }, [
        h('div', { key: 't', style: { fontSize: 13, fontWeight: 600, color: COLORS.text } }, title),
        ...children,
      ])
    }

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

    function Panel(props: { onClose: () => void }) {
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
        const timer = window.setInterval(fetchStatus, 5000)
        return function () {
          alive = false
          window.clearInterval(timer)
        }
      }, [reload])

      const qrKey = status?.qr?.updatedAt ?? 0
      const weixin = status?.weixin
      const qq = status?.qq
      const security = status?.security

      const weixinColor = weixin === undefined
        ? COLORS.idle
        : weixin.connected ? COLORS.ok : weixin.enabled ? COLORS.warn : COLORS.idle
      const qqColor = qq === undefined
        ? COLORS.idle
        : qq.connected ? COLORS.ok : qq.enabled ? COLORS.warn : COLORS.idle

      const body: any[] = []
      body.push(h('div', {
        key: 'head',
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
      }, [
        h('div', { key: 'title', style: { fontSize: 16, fontWeight: 650, color: COLORS.text } }, 'Claw 渠道桥'),
        h('button', {
          key: 'close',
          type: 'button',
          'aria-label': '关闭',
          onClick: props.onClose,
          style: {
            border: 0, background: 'transparent', color: COLORS.muted, fontSize: 18,
            cursor: 'pointer', lineHeight: '24px', padding: '0 4px',
          },
        }, '×'),
      ]))

      if (error !== '') {
        body.push(h('div', {
          key: 'err',
          style: { fontSize: 13, color: COLORS.error, border: `1px solid ${COLORS.border}`, borderRadius: 10, padding: '8px 10px' },
        }, `状态读取失败：${error}`))
      }

      body.push(section('微信', [
        h('div', { key: 's', style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 } }, [
          dot(weixinColor),
          h('span', { key: 'd', style: { color: COLORS.text } }, weixin?.detail ?? '加载中'),
        ]),
        line('账号', weixin?.account !== undefined && weixin.account !== '' ? weixin.account : '未绑定'),
        line('最后消息', formatAge(weixin?.lastEventAt ?? null)),
        weixin?.enabled === false
          ? h('div', { key: 'off', style: { fontSize: 12, color: COLORS.muted } }, '未启用：在插件配置中设置 weixin.enabled = true')
          : null,
        weixin !== undefined && weixin.hasToken === false && status?.qr?.available === true
          ? h('div', { key: 'qr', style: { display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' } }, [
            h('img', {
              key: 'img',
              src: `${QR_URL}?v=${qrKey}`,
              alt: '微信登录二维码',
              width: 220,
              height: 220,
              style: { background: '#fff', borderRadius: 10, border: `1px solid ${COLORS.border}` },
            }),
            h('div', { key: 'hint', style: { fontSize: 12, color: COLORS.muted, textAlign: 'center' } }, '用手机微信扫码；二维码过期会自动刷新，点“刷新”可立即拉取最新状态。'),
          ])
          : null,
      ].filter(Boolean)))

      body.push(section('QQ 官方机器人', [
        h('div', { key: 's', style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 } }, [
          dot(qqColor),
          h('span', { key: 'd', style: { color: COLORS.text } }, qq?.detail ?? '加载中'),
        ]),
        line('AppID', qq?.appId ? qq.appId : '未配置'),
        line('环境', qq?.sandbox === true ? '沙箱' : '正式'),
        qq?.enabled !== true
          ? h('div', { key: 'off', style: { fontSize: 12, color: COLORS.muted } }, '未启用：在插件配置中设置 qq.enabled = true，并填写 appId / clientSecret。')
          : qq?.configured === false
            ? h('div', { key: 'miss', style: { fontSize: 12, color: COLORS.error } }, '缺少 AppID 或 AppSecret。')
            : null,
      ].filter(Boolean)))

      if (security !== undefined) {
        body.push(section('权限与规模', [
          line('管理员', `${security.owners} 人`),
          line('私聊', security.privateMode),
          line('群聊', security.groupMode),
          line('配对码', security.pairing ? '允许' : '关闭'),
          line('已建会话', `${status?.peers ?? 0} 个`),
          line('运行时长', status === null ? '—' : formatUptime(status.uptimeMs ?? 0)),
        ]))
      }

      body.push(h('div', {
        key: 'actions',
        style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
      }, [
        h('span', { key: 'v', style: { fontSize: 12, color: COLORS.muted } }, status === null ? '' : `v${status.version}`),
        h('button', {
          key: 'refresh',
          type: 'button',
          onClick: function () { setReload(function (value: number) { return value + 1 }) },
          style: {
            border: `1px solid ${COLORS.border}`, background: 'transparent', color: COLORS.text,
            borderRadius: 8, padding: '6px 12px', fontSize: 13, cursor: 'pointer',
          },
        }, '刷新'),
      ]))

      return h('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 1000, display: 'flex',
          alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,.35)', padding: 16,
        },
        onClick: function (event: any) { if (event.target === event.currentTarget) props.onClose() },
      }, [
        h('div', {
          key: 'card',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': 'Claw 渠道桥状态',
          style: {
            width: 460, maxWidth: 'calc(100vw - 32px)', maxHeight: '82vh', overflow: 'auto',
            background: COLORS.surface, color: COLORS.text, borderRadius: 16,
            border: `1px solid ${COLORS.border}`, boxShadow: '0 24px 64px rgba(0,0,0,.28)',
            padding: 20, display: 'flex', flexDirection: 'column', gap: 12,
          },
        }, body),
      ])
    }

    function Seat(props: { wide?: boolean }) {
      const [open, setOpen] = useState(false)
      useEffect(function () {
        if (!open) return undefined
        function onKey(event: any) { if (event.key === 'Escape') setOpen(false) }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [open])

      return h('div', { style: { width: '100%' } }, [
        h('button', {
          key: 'btn',
          type: 'button',
          title: 'Claw 渠道桥',
          'aria-label': '打开 Claw 渠道桥状态',
          onClick: function () { setOpen(true) },
          style: {
            display: 'flex', alignItems: 'center', gap: 8, width: '100%',
            minHeight: 40, padding: '6px 8px', border: 0, borderRadius: 10,
            background: 'transparent', color: COLORS.text, cursor: 'pointer',
            fontSize: 13, textAlign: 'left',
          },
        }, [
          dot(COLORS.brand),
          props?.wide === false ? null : h('span', { key: 'label' }, 'Claw'),
          h('span', { key: 'hint', style: { color: COLORS.muted, fontSize: 12, marginLeft: 'auto' } }, '微信 / QQ'),
        ]),
        open ? h(Panel, { key: 'panel', onClose: function () { setOpen(false) } }) : null,
      ])
    }

    module.exports.apply = function apply(ctx: any) {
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

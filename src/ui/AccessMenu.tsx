import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { LOGOUT_ALL_CONFIRM_MS, type AuthState } from '../contract/access'
import { portrait, type Settings } from '../contract/site'
import { accessError, greeting, remaining } from '../art/access'
import { time } from '../art/format'
import { observeOutsideDismiss } from '../platform/lifecycle'
import { seedOf } from '../theatre/cast'

interface Props {
  state: AuthState
  settings: Settings
  login: (username: string, password: string) => Promise<boolean>
  logout: (everywhere: boolean) => void
  refresh: () => void
  clear: () => void
}
/** Decorative code on the badge: the same account always prints the same bars. */
function Barcode({ text }: { text: string }) {
  let seed = seedOf(text),
    x = 0
  const bars = Array.from({ length: 34 }, () => {
    seed = Math.imul(seed ^ (seed >>> 13), 1540483477) >>> 0
    const bar = { x, w: 1 + (seed % 3) }
    x += bar.w + 1 + ((seed >>> 4) % 3)
    return bar
  })
  return (
    <svg className="ac-code" viewBox={`0 0 ${x} 20`} preserveAspectRatio="none" aria-hidden="true">
      {bars.map((b) => (
        <rect key={b.x} x={b.x} width={b.w} height="20" />
      ))}
    </svg>
  )
}
export function AccessMenu({ state, settings, login, logout, refresh, clear }: Props) {
  const [open, setOpen] = useState(false),
    [place, setPlace] = useState<CSSProperties>({}),
    [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [reveal, setReveal] = useState(false),
    [secret, setSecret] = useState(false),
    [confirming, confirm] = useState(false),
    [stamped, stamp] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    first = useRef<HTMLInputElement>(null),
    second = useRef<HTMLInputElement>(null),
    visit = useRef(0),
    title = useId()
  const signed = state.kind === 'authenticated'
  const [gaze, line] = greeting(
    state,
    reveal ? 'shown' : secret && (password || !state.error) ? 'hidden' : 'off',
  )

  function close(back = false) {
    visit.current++
    setOpen(false)
    setPassword('')
    setReveal(false)
    setSecret(false)
    confirm(false)
    clear()
    if (back) trigger.current?.focus()
  }
  useLayoutEffect(() => {
    if (!open) return
    const align = () => {
      const r = trigger.current!.getBoundingClientRect(),
        bar = trigger.current!.closest('header')!.getBoundingClientRect()
      setPlace({
        top: Math.max(r.bottom, bar.bottom) + 8,
        right: Math.max(12, document.documentElement.clientWidth - r.right),
      })
    }
    align()
    window.addEventListener('resize', align)
    window.addEventListener('scroll', align, { passive: true })
    const stop = observeOutsideDismiss(() => [trigger.current, panel.current], close)
    return () => {
      window.removeEventListener('resize', align)
      window.removeEventListener('scroll', align)
      stop()
    }
  }, [open])
  useEffect(() => {
    if (open) {
      refresh()
      ;(first.current ?? panel.current)?.focus({ preventScroll: true })
    }
  }, [open])
  useEffect(() => confirm(false), [state.kind])
  useEffect(() => {
    if (!confirming) return
    const timer = window.setTimeout(() => confirm(false), LOGOUT_ALL_CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [confirming])
  useEffect(() => {
    if (!stamped) return
    const timer = window.setTimeout(() => stamp(false), 1800)
    return () => clearTimeout(timer)
  }, [stamped])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (state.busy) return
    const owner = visit.current,
      pending = login(username, password)
    setPassword('')
    setReveal(false)
    const ok = await pending
    if (ok) stamp(true)
    if (owner !== visit.current) return
    if (ok) close(true)
    else second.current?.focus()
  }
  const name = signed ? state.username : '登录'
  return (
    <>
      <button
        ref={trigger}
        id="accessBtn"
        className={'mode ac-btn' + (stamped ? ' is-stamped' : '')}
        data-state={state.kind}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`网站登录状态：${signed ? state.username : '未登录'}`}
        title="网站登录，与节点 TOTP 相互独立"
        onClick={() => (open ? close() : setOpen(true))}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M9 3.5h6M12 3.5V7M5 7h14v13.5H5z" />
          {signed ? (
            <path d="m8.5 13 2.5 2.5 4.5-5" />
          ) : (
            <>
              <circle cx="12" cy="12" r="2.1" />
              <path d="M8.4 17.4c.7-1.6 2-2.4 3.6-2.4s2.9.8 3.6 2.4" />
            </>
          )}
        </svg>
        <span>{stamped ? '签到成功' : name}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            className="ac card"
            style={place}
            role="dialog"
            aria-labelledby={title}
            tabIndex={-1}
            data-state={state.kind}
          >
            <div className="ac-top">
              <span className="kicker">
                <i />
                {signed ? 'ON DUTY' : 'CHECK IN'}
              </span>
              <h2 id={title}>{signed ? '观测员工牌' : '网站登录'}</h2>
              <p className="ac-say">{line}</p>
              {settings.show_char === 'on' && (
                <div className="ac-face" data-gaze={gaze} aria-hidden="true">
                  <img src={portrait(settings, false)} data-builtin={!settings.char_url} alt="" />
                  <img
                    src={portrait(settings, true)}
                    data-builtin={!settings.char_awake_url && !settings.char_url}
                    alt=""
                  />
                </div>
              )}
              <button type="button" className="ac-x" aria-label="关闭" onClick={() => close(true)}>
                ×
              </button>
            </div>
            {state.notice && (
              <p className="ac-note warn" role="status">
                当前会话已失效，未能确认其他会话是否已撤销。
              </p>
            )}
            {signed ? (
              <div className="ac-body">
                <div className="ac-badge">
                  <b>{state.username}</b>
                  <Barcode text={state.username} />
                </div>
                <dl>
                  <dt>空闲到期</dt>
                  <dd>
                    {time(state.idleExpiresMs)}
                    {state.idleExpiresMs != null && <small>{remaining(state.idleExpiresMs, Date.now())}</small>}
                  </dd>
                  <dt>绝对到期</dt>
                  <dd>{state.expiresMs == null ? '无固定期限' : time(state.expiresMs)}</dd>
                </dl>
                <div className="ac-act">
                  <button type="button" className="pst-btn" disabled={state.busy} onClick={() => logout(false)}>
                    退出当前会话
                  </button>
                  <button
                    type="button"
                    className={'pst-btn' + (confirming ? ' danger' : '')}
                    disabled={state.busy}
                    onClick={() => {
                      confirm(!confirming)
                      if (confirming) logout(true)
                    }}
                  >
                    {confirming ? '确认退出全部会话？' : '退出全部会话'}
                  </button>
                </div>
                {state.error && (
                  <p className="ac-note bad" role="alert">
                    {accessError(state.error)}
                  </p>
                )}
                <p className="ac-note">退出后，本页会断开终端并以访客身份重新加载数据。远端终端不会结束。</p>
              </div>
            ) : (
              <form className="ac-body" noValidate onSubmit={submit}>
                <p className="ac-note">
                  {state.kind === 'disabled'
                    ? '当前部署未启用网站登录，可直接浏览数据，并用节点 TOTP 连接终端。'
                    : '登录后可访问受保护的数据和 WebSSH。打开终端还需要该节点的验证码。'}
                </p>
                <label>
                  <span>用户名</span>
                  <input
                    ref={first}
                    name="username"
                    autoComplete="username"
                    autoCapitalize="off"
                    spellCheck={false}
                    value={username}
                    disabled={state.busy}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
                <label>
                  <span>密码</span>
                  <input
                    ref={second}
                    name="password"
                    type={reveal ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    disabled={state.busy}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={() => setSecret(true)}
                    onBlur={() => setSecret(false)}
                  />
                </label>
                <button
                  type="button"
                  className="ac-eye"
                  aria-pressed={reveal}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setReveal(!reveal)}
                >
                  {reveal ? '隐藏密码' : '显示密码'}
                </button>
                {state.error && (
                  <p className="ac-note bad" role="alert">
                    {accessError(state.error)}
                  </p>
                )}
                <button className="pst-btn primary" type="submit" disabled={state.busy}>
                  {state.busy ? '正在登录' : '登录'}
                </button>
                {state.kind === 'disabled' && (
                  <button type="button" className="pst-btn" disabled={state.checking} onClick={refresh}>
                    重新检查登录状态
                  </button>
                )}
              </form>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}

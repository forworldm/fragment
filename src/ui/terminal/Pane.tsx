import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  RETRY_LIMITS,
  SSH_CONFIRM_MS,
  type SshAction,
  type SshTabView,
  type TerminalSurface,
} from '../../contract/terminal'
import { endings, sshStatus, sshTone } from '../../art/terminal'
import type { Character } from '../../theatre/characters'
import { remoteCue } from '../../theatre/remote'
import { Face } from '../Common'
import { Gate } from './Gate'
import { Keys } from './Keys'

interface Props {
  tab: SshTabView
  surface: TerminalSurface<HTMLElement>
  active: boolean
  wide: boolean
  keys: boolean
  host: Character
  act: (action: SshAction) => void
}
export function Pane({ tab, surface, active, wide, keys, host, act }: Props) {
  const root = useRef<HTMLElement>(null),
    glass = useRef<HTMLDivElement>(null),
    slot = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null),
    fit = useRef(() => {}),
    reading = useRef((_value: boolean) => {})
  const [confirming, confirm] = useState(false)
  const { id, phase } = tab
  const asking = phase === 'auth' || tab.form.authMode !== '',
    ended = phase === 'ended' && !asking,
    live = phase === 'ready' || phase === 'replaying',
    dialing = ['connecting', 'retry_wait', 'draining'].includes(phase),
    left = Math.max(0, RETRY_LIMITS.maxRunAttempts - tab.attempt),
    cue = remoteCue(tab),
    [title, detail] = endings[tab.endReason] ?? endings.shell_exit
  const send = (type: 'retry' | 'disconnect' | 'terminate') => act({ type, id })

  fit.current = () => {
    if (active) act({ type: 'fit', id })
  }
  reading.current = (value) => act({ type: 'reading', id, value })
  useEffect(() => {
    if (!active) return
    let visible = false, watching = true
    const update = () => reading.current(visible && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      if (!watching) return
      visible = entry.isIntersecting
      update()
    })
    observer.observe(glass.current!)
    document.addEventListener('visibilitychange', update)
    return () => {
      watching = false
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
      reading.current(false)
    }
  }, [id, active])
  useLayoutEffect(() => {
    // Borrowed from the workspace: unmounting only detaches it, the scrollback survives.
    const screen = surface.element
    slot.current!.append(screen)
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fit.current())
    })
    observer.observe(glass.current!)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      screen.remove()
    }
  }, [id])
  useEffect(() => {
    if (!active || !live) confirm(false)
    // Take the focus only when it is idle or already in this panel, and never from a tab being renamed or walked.
    const frame = requestAnimationFrame(() => {
      fit.current()
      const owner = document.activeElement,
        panel = root.current?.closest('.tty')
      if (!active || (owner && owner !== document.body && !panel?.contains(owner))) return
      const tabs = owner?.closest<HTMLElement>('.tty-tabs')
      if (tabs && (owner instanceof HTMLInputElement || tabs.dataset.nav === 'keyboard')) return
      if (asking) field.current?.focus({ preventScroll: true })
      else if (phase === 'ready') surface.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [active, wide, phase, tab.loading, asking])
  useEffect(() => {
    if (!confirming) return
    const timer = window.setTimeout(() => confirm(false), SSH_CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [confirming])

  return (
    <section
      ref={root}
      id={'tty-pane-' + id}
      className={'tty-pane is-' + sshTone(phase)}
      data-phase={phase}
      data-working={tab.working}
      role="tabpanel"
      aria-labelledby={'tty-tab-' + id}
      hidden={!active}
    >
      <div className="tty-bar">
        <span className="tty-face" aria-hidden="true">
          <Face person={host} pose={tab.working ? 'work' : 'idle'} />
        </span>
        <div className="tty-state">
          <span role="status">
            <i />
            {sshStatus(tab)}
          </span>
          <em title={host.name + '：' + cue.line}>
            {host.name}：{cue.line}
          </em>
        </div>
        {tab.title && (
          <bdi className="tty-title" title={tab.title}>
            {tab.title}
          </bdi>
        )}
        {phase === 'retry_wait' && (
          <span className="tty-signal" role="img" aria-label={`本轮还可重连 ${left} 次`}>
            <small aria-hidden="true">
              重连余 {left}/{RETRY_LIMITS.maxRunAttempts}
            </small>
            {Array.from({ length: RETRY_LIMITS.maxRunAttempts }, (_, i) => (
              <i key={i} className={i < left ? 'on' : ''} />
            ))}
          </span>
        )}
        <div className="tty-act">
          {tab.sessionId && <code title="会话标识">#{tab.sessionId.slice(0, 8)}</code>}
          {live && (
            <>
              <button type="button" onClick={() => send('retry')}>
                重连
              </button>
              <button type="button" onClick={() => send('disconnect')}>
                断开
              </button>
              <button
                type="button"
                className={confirming ? 'danger' : ''}
                onClick={() => {
                  confirm(!confirming)
                  if (confirming) send('terminate')
                }}
              >
                {confirming ? '确认结束远端终端？' : '结束会话'}
              </button>
            </>
          )}
          {dialing && (
            <button type="button" onClick={() => send('disconnect')}>
              取消
            </button>
          )}
          {!live && !dialing && !asking && !ended && (
            <>
              {tab.canResume && (
                <button type="button" onClick={() => send('retry')}>
                  重连
                </button>
              )}
              {tab.sessionId && (
                <button type="button" onClick={() => act({ type: 'form', id, mode: 'attach' })}>
                  TOTP 接管
                </button>
              )}
              <button type="button" onClick={() => act({ type: 'form', id, mode: 'new' })}>
                新建终端
              </button>
            </>
          )}
        </div>
      </div>
      <div className={'tty-glass' + (phase === 'ready' ? '' : ' is-locked')} ref={glass}>
        <div className="tty-slot" ref={slot} />
        {(phase === 'replaying' || phase === 'connecting' || phase === 'draining') && (
          <div className="tty-sweep" aria-hidden="true" />
        )}
        {(asking || ended) && (
          <div className="tty-door">
            <figure aria-hidden="true">
              <figcaption>{cue.line}</figcaption>
              <Face person={host} pose={cue.pose} />
            </figure>
            {asking ? (
              <Gate tab={tab} act={act} field={field} />
            ) : (
              <div className="tty-gate" data-kind="ended">
                <span className="kicker off">
                  <i />
                  {title}
                </span>
                <h3>会话已结束</h3>
                <p>{detail}</p>
                <button
                  type="button"
                  className="pst-btn primary"
                  onClick={() => act({ type: 'form', id, mode: 'new' })}
                >
                  新建终端（输入新 TOTP）
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      {keys && (
        <Keys id={id} enabled={active && phase === 'ready' && !asking} act={act} focus={surface.focus} />
      )}
    </section>
  )
}

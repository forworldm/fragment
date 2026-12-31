import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Link, Mode, Page, Settings } from '../contract/site'
import type { Server } from '../contract/bling'
import { portrait } from '../contract/site'
import { nameOf, reach } from '../domain/signal'
import { clock, pad, time } from '../art/format'
import { get, put } from '../platform/storage'
import { seedOf } from '../theatre/cast'
import avatar from '../art/sky/brand-avatar.svg?raw'
import backdrop from '../art/sky/chrome.html?raw'
import { brandEmblem, needsSystemTitle } from '../art/sky/emblem'

const links = [
  ['dashboard', '总览'],
  ['duty', '值班室'],
  ['traffic', '流量'],
  ['stability', '链路'],
  ['worldmap', '星图'],
  ['billing', '账本'],
]
export const Ambient = memo(function Ambient() {
  const motes = Array.from(
    { length: 14 },
    () =>
      `<i style="left:${Math.random() * 100}%;top:${20 + Math.random() * 80}%;width:${1.5 + Math.random() * 2}px;aspect-ratio:1;animation-delay:-${Math.random() * 20}s;animation-duration:${15 + Math.random() * 18}s"></i>`,
  ).join('')
  return (
    <div
      style={{ display: 'contents' }}
      dangerouslySetInnerHTML={{ __html: backdrop.replace('id="motes" aria-hidden="true">', '$&' + motes) }}
    />
  )
})
interface FrameProps {
  children?: ReactNode
  settings: Settings
  page: Page
  link: Link
  updated?: number
  appearance: {
    hud: boolean
    dark: boolean
    moving: boolean
    mode: Mode
    label: string
    cycle: () => void
    toggle: () => void
  }
}
export function Header({ settings: s, page, link, updated, appearance: a, children }: FrameProps) {
  const [tip, setTip] = useState<CSSProperties | null>(null)
  useEffect(() => {
    if (tip) {
      const timer = window.setTimeout(() => setTip(null), 1400)
      return () => clearTimeout(timer)
    }
  }, [tip])
  const mode = a.hud ? (a.dark ? 'dark' : 'light') : a.mode
  const live = {
    opening: '正在连接',
    live: '实时连接',
    polling: '轮询更新',
    lost: '连接中断',
    denied: '需要登录',
  }[link]
  return (
    <header className="top">
      <a className="brand" href="#/">
        <span
          className="brand-mark"
          id="brandIcon"
          hidden={s.brand_icon === 'none'}
          dangerouslySetInnerHTML={{ __html: s.brand_icon === 'avatar' ? avatar : brandEmblem('header') }}
        />
        <span className="brand-wordmark">
          <b id="brandName" className={needsSystemTitle(s.site) ? 'system-title' : ''}>
            {s.site}
          </b>
          <small>{s.brand_sub.toUpperCase()}</small>
        </span>
      </a>
      <nav className="nav" id="nav" aria-label="主导航">
        {links.map(([id, title]) => {
          const on = id === (page === 'detail' ? 'dashboard' : page)
          return id === 'duty' && s.duty_room === 'off' ? null : (
            <a
              key={id}
              href={id === 'dashboard' ? '#/' : '#/' + id}
              data-p={id}
              className={on ? 'on' : ''}
              aria-current={on ? 'page' : undefined}
            >
              {title}
            </a>
          )
        })}
      </nav>
      <div className="top-r">
        <span
          title={updated != null ? `${live} · 快照 ${time(updated, true)}` : live}
          id="live"
          className={`live ${link === 'lost' || link === 'denied' ? 'bad' : link === 'opening' ? '' : 'ok'}`}
        >
          <i />
          <em id="liveTxt">{live}</em>
        </span>
        <button
          className="motion"
          id="motionBtn"
          aria-label="切换背景动效"
          aria-pressed={a.moving}
          title={a.moving ? '暂停背景动效' : '开启背景动效'}
          onClick={a.toggle}
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor">
            <path
              d={a.moving ? 'M2 10h2l2-5 3 10 3-10 2 5h4' : 'M7 5v10M13 5v10'}
              strokeWidth={a.moving ? 1.3 : 2}
            />
          </svg>
          <span>{a.moving ? '动效' : '静止'}</span>
        </button>
        <button
          className="mode"
          id="modeBtn"
          aria-label="切换配色"
          title={'配色：' + a.label + (a.hud ? ' · 点按切换，共六套' : '')}
          onClick={(e) => {
            a.cycle()
            const r = e.currentTarget.getBoundingClientRect()
            if (a.hud) setTip({ right: Math.max(8, window.innerWidth - r.right), top: r.bottom + 8 })
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            {mode === 'dark' ? (
              <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
            ) : mode === 'light' ? (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </>
            ) : (
              <>
                <circle cx="12" cy="12" r="8" />
                <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
              </>
            )}
          </svg>
          <span>{a.label}</span>
        </button>
        {children}
        {tip && (
          <div className="nm-pal-tip is-on" style={tip} role="status">
            PALETTE · {a.label} · {a.dark ? '深色' : '浅色'}
          </div>
        )}
      </div>
    </header>
  )
}
export function Footer({ settings: s }: { settings: Settings }) {
  return (
    <footer>
      <a className="sig" href="#/">
        NANOMUSE <span>{s.version_tag}</span>
      </a>
      <span className="zh">{s.footer_text || `${s.site} · 系统观测中`}</span>
      <span className="r">POWERED BY BLING</span>
    </footer>
  )
}
const corners = ['tl', 'tr', 'bl', 'br']
export const Corners = ({ prefix }: { prefix: string }) => (
  <>
    {corners.map((c) => (
      <i key={c} className={`${prefix}-cn ${prefix}-cn-${c}`} />
    ))}
  </>
)

export function Boot({
  settings: s,
  nodes,
  loaded,
  reduced,
  configured,
}: {
  settings: Settings
  nodes: Server[]
  loaded: boolean
  reduced: boolean
  configured: boolean
}) {
  const [phase, setPhase] = useState<'scan' | 'lock' | 'out' | 'end'>('scan')
  const [progress, setProgress] = useState(0.08)
  const [ready, setReady] = useState(false)
  const [seen] = useState(() => get('booted', '', true))
  const [start] = useState(() => performance.now())
  const show =
    !reduced &&
    s.ui_skin === 'hud' &&
    s.boot_screen !== 'off' &&
    (!seen || s.boot_screen === 'always') &&
    phase !== 'end'
  useLayoutEffect(() => {
    if (!show) return
    document.documentElement.dataset.boot = 'on'
    return () => {
      delete document.documentElement.dataset.boot
    }
  }, [show])
  useEffect(() => {
    if (!show) return
    if (phase === 'out') {
      put('booted', '1', true)
      const finish = setTimeout(() => setPhase('end'), 460)
      return () => clearTimeout(finish)
    }
    const skip = () => setPhase('out')
    const timeout = window.setTimeout(
      skip,
      phase === 'lock' ? 600 : Math.max(0, 7000 + start - performance.now()),
    )
    window.addEventListener('keydown', skip)
    return () => {
      window.removeEventListener('keydown', skip)
      clearTimeout(timeout)
    }
  }, [show, phase, start])
  useEffect(() => {
    if (!show || phase !== 'scan') return
    let raf = 0,
      last = performance.now()
    const limit = !configured ? 0.2 : loaded ? 1 : 0.34
    const frame = (t: number) => {
      const dt = Math.min(64, t - last)
      last = t
      const aim = Math.min(limit, 0.08 + (0.92 * (t - start)) / 2800)
      setProgress((old) => Math.min(aim, old + ((dt * 0.92) / 2800) * 2.5))
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [show, phase, loaded, configured, start])
  useEffect(() => {
    if (progress >= 1 && phase === 'scan') setPhase('lock')
  }, [progress, phase])
  if (!show) return null
  const lock = progress >= 1
  function mark(i: number) {
    const fraction = (i + 1) / nodes.length,
      active = progress >= 0.34 + fraction * 0.33,
      answered = progress >= 0.67 + fraction * 0.33 - 1e-6
    const online = reach(nodes[i])
    return {
      className: active ? 'on' + (answered ? (online === null ? '' : online ? ' up' : ' down') : '') : '',
      label: !answered ? '···' : online === null ? '?' : online ? 'OK' : 'NO SIGNAL',
    }
  }
  return (
    <div
      className={`nm-link ${lock ? 'lock' : ''} ${phase === 'out' ? 'out' : ''}`}
      id="nmLink"
      role="button"
      tabIndex={0}
      aria-label="跳过建立链路动画"
      onClick={() => setPhase('out')}
      style={{ '--p': progress } as CSSProperties}
    >
      <b className="nl-wm">NANO MUSE</b>
      <div className="nl-stage">
        <div className="nl-radar">
          <i className="nl-orbit" />
          <i className="nl-ticks" />
          <i className="nl-sweep" />
          {nodes.map((n, i) => {
            const hash = seedOf(n.id),
              theta = ((hash % 360) * Math.PI) / 180,
              r = 11 + ((hash >>> 9) % 1000) * 0.034
            return (
              <i
                key={n.id}
                className={'nl-blip ' + mark(i).className}
                style={{ left: 50 + Math.cos(theta) * r + '%', top: 50 + Math.sin(theta) * r + '%' }}
              />
            )
          })}
        </div>
        {s.show_char === 'on' && (
          <div
            className={`nl-char ${ready ? 'is-ready' : ''} ${s.char_url || s.char_awake_url ? 'is-raw' : ''}`}
          >
            <img className="nl-ghost" src={portrait(s, true)} onLoad={() => setReady(true)} alt="" />
            <div className="nl-win">
              <img className="nl-solid" src={portrait(s, true)} alt="" />
            </div>
            <i className="nl-line" />
          </div>
        )}
        <i className="nl-shade" />
      </div>
      <Corners prefix="nl" />
      <div className="nl-top">
        <span>NM-LINK // NODE OBSERVATORY</span>
        <span className="nl-count">{loaded ? nodes.length : '--'} NODES</span>
      </div>
      <div className="nl-panel">
        <div className="nl-head">
          <b className="nl-pct">{pad(Math.floor(progress * 100 + 1e-6))}</b>
          <p>
            <strong>{lock ? 'LINK ESTABLISHED' : 'ESTABLISHING LINK'}</strong>
            <span>{lock ? '链路已建立 · 同步完成' : '建立链路 · 全息同步'}</span>
          </p>
        </div>
        <ol className="nl-steps">
          {['读取配置', '拉取节点', '实时通道'].map((step, i) => (
            <li
              key={step}
              className={progress >= [0.34, 0.67, 1][i] ? 'ok' : progress >= [0, 0.34, 0.67][i] ? 'cur' : ''}
            >
              {step}
              <em>{['CONFIG', 'NODES', 'LIVE'][i]}</em>
            </li>
          ))}
        </ol>
        <ul className="nl-log">
          {nodes.slice(0, 40).map((n, i) => (
            <li key={n.id} className={mark(i).className} style={{ order: mark(i).label === '···' ? 0 : 1 }}>
              <span>LINK ▸ {nameOf(n)}</span>
              <b>{mark(i).label}</b>
            </li>
          ))}
        </ul>
        <div className="nl-bar">
          <i />
        </div>
      </div>
      <div className="nl-foot">CLICK TO SKIP ▸</div>
    </div>
  )
}

export function StageTime({ session = false }: { session?: boolean }) {
  const [time, setTime] = useState(() => new Date())
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && (ref.current?.getBoundingClientRect().bottom ?? 0) > 0) setTime(new Date())
    }, 1000)
    return () => clearInterval(timer)
  }, [])
  const secs = Math.floor(performance.now() / 1000)
  return session ? (
    <span ref={ref} className="nx-up">
      {pad(Math.floor(secs / 3600))}:{pad(Math.floor(secs / 60) % 60)}:{pad(secs % 60)}
    </span>
  ) : (
    <span ref={ref} className="nb-clock nx-clock">
      {time.getFullYear()}/{pad(time.getMonth() + 1)}/{pad(time.getDate())} {clock(time)}
    </span>
  )
}

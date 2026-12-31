import { useEffect, useRef, useState, useLayoutEffect, Fragment, type ReactNode } from 'react'
import { type Server, type Read, query } from '../contract/bling'
import { detailLink, portrait, type Link, type Settings } from '../contract/site'
import { type Concern, causes, overview, nameOf, reach } from '../domain/signal'
import { both } from '../domain/billing'
import { haloSlots, known, mean } from '../domain/timeline'
import { bytes, speed, pct, due, pad } from '../art/format'
import { brandEmblem, needsSystemTitle } from '../art/sky/emblem'
import { Corners, StageTime } from './Frame'
import { Value, Loading } from './Common'

type Data = { nodes: Server[]; watch: Concern[]; settings: Settings; loaded: boolean }
const titles = { offline: '离线', cpu: 'CPU', ram: '内存', disk: '磁盘', expiry: '到期' }
const reason = (c: Concern) =>
  c.kind === 'offline' ? '离线' : c.kind === 'expiry' ? due(c.value) : titles[c.kind] + ' ' + pct(c.value, 0)
function breakdown({ loaded, nodes, watch }: Data) {
  if (!loaded) return '等待节点上报'
  if (!watch.length) return nodes.length ? '全部正常' : '尚无节点'
  return causes
    .map((k) => {
      const count = watch.filter((w) => w.kind === k).length
      return count ? count + ' ' + (k === 'cpu' ? '负载' : titles[k]) : ''
    })
    .filter(Boolean)
    .join(' · ')
}
function Dots({ nodes }: { nodes: Server[] }) {
  return (
    <>
      {nodes.slice(0, 60).map((n) => (
        <i
          key={n.id}
          title={nameOf(n)}
          className={reach(n) === true ? 'on' : reach(n) === false ? 'off' : ''}
        />
      ))}
      {nodes.length > 60 && <em>+{nodes.length - 60}</em>}
    </>
  )
}
function WatchStrip({ watch, loaded, focus }: { watch: Concern[]; loaded: boolean; focus: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const labels = watch.map((c) => reason(c) + nameOf(c.node)).join('\n')
  useLayoutEffect(() => {
    const el = ref.current!
    function fit() {
      const rows = Array.from(el.querySelectorAll<HTMLElement>('.ws-row'))
      rows.forEach((r) => (r.hidden = false))
      const height = el.clientHeight
      const hidden = rows.map((r) => r.offsetTop + r.offsetHeight > height + 1)
      rows.forEach((r, i) => (r.hidden = hidden[i]))
    }
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    fit()
    document.fonts.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone', fit)
    }
  }, [labels])
  return (
    <aside className="watch-strip">
      <h2>待关注</h2>
      <div ref={ref} className="ws-list" id="watchList">
        {watch.length ? (
          watch.slice(0, 12).map((c) => (
            <a
              key={c.node.id}
              className={'ws-row ' + c.kind}
              href={detailLink(c.node.id)}
              title={nameOf(c.node) + ' · ' + reason(c)}
            >
              <span className="ws-name">{nameOf(c.node)}</span>
              <span className="ws-tag">{reason(c)}</span>
            </a>
          ))
        ) : (
          <span className="ws-empty">{loaded ? '当前没有需要关注的节点' : '等待实时连接'}</span>
        )}
      </div>
      {watch.length > 0 && (
        <button className="ws-all" id="watchAll" onClick={focus}>
          查看全部 {watch.length} 台 ↗
        </button>
      )}
    </aside>
  )
}
function Figure({ text }: { text: string }) {
  const [number, unit] = text.split(' ')
  return (
    <>
      {number}
      <span className="hx-u">{unit}</span>
    </>
  )
}

export function Stage(props: Data & { link: Link }) {
  const { settings: s, nodes, watch, loaded } = props
  const { on, count, off, rate, total, awake } = overview(nodes)
  const [ready, setReady] = useState(s.show_char === 'off'),
    [enter, inView] = useState(false),
    [outside, setOutside] = useState(false)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const raf = requestAnimationFrame(() => inView(true))
    const io = new IntersectionObserver(([e]) => setOutside(!e.isIntersecting))
    io.observe(ref.current!)
    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
    }
  }, [])
  const today = new Date(),
    first = watch[0],
    tone = (c: Concern) => (c.kind === 'offline' ? 'sl-bad' : 'sl-warn')
  const phase = awake ? 'RESONANCE' : 'LISTENING',
    title = !s.hero_title || /^nano\s?muse$/i.test(s.hero_title) ? 'NANO MUSE' : s.hero_title
  const net = `↑ ${speed(rate.tx)} · ↓ ${speed(rate.rx)}`,
    transfer = `↑ ${bytes(total.tx)} · ↓ ${bytes(total.rx)}`
  const all = loaded ? `${on} / ${count}` : '--'
  return (
    <section
      ref={ref}
      className={`nm-hx ${!awake ? 'is-sleep' : ''} ${ready ? 'is-ready' : ''} ${enter ? 'is-in' : ''} ${outside ? 'is-off' : ''} ${s.show_char === 'off' ? 'no-char' : ''}`}
      aria-label="总览首屏"
    >
      <div className="nb-stage">
        <div className="nb-bg" />
        <div className="nb-hex" />
        <div className="nb-wm" aria-hidden="true">
          MUSE
        </div>
        {s.show_char === 'on' && (
          <div className="nb-char">
            {[false, true].map((open) => (
              <img
                key={String(open)}
                className={'nb-char-' + (open ? 'open' : 'closed')}
                src={portrait(s, open)}
                alt=""
                decoding="async"
                onLoad={() => setReady(true)}
                onError={(e) => {
                  if (!e.currentTarget.dataset.fallback) {
                    e.currentTarget.dataset.fallback = '1'
                    e.currentTarget.src = open ? './char-awake-cutout.webp' : './char-sleep-cutout.webp'
                  }
                }}
              />
            ))}
          </div>
        )}
        <div className="nb-shade" />
        <div className="nb-scan" />
        <div className="nb-top">
          <span className="nb-sys">
            <i className="nb-led" />
            <b className="nb-sys-t">
              {props.link === 'lost'
                ? 'LINK LOST'
                : props.link === 'denied'
                  ? 'LOGIN REQUIRED'
                  : loaded
                    ? 'SYSTEM ONLINE'
                    : 'CONNECTING'}
            </b>
          </span>
          <span className="nb-top-mid">
            OBSERVATORY <em>|</em> NODES <b className="hx-nodes">{all}</b> <em>|</em> SESSION{' '}
            <StageTime session />
          </span>
          <StageTime />
        </div>
        <div className="nb-ticker">
          <div className="nb-ticker-in hx-tick">
            {[1, 2].map((i) => (
              <Fragment key={i}>
                {watch.map((c) => (
                  <span key={c.node.id}>
                    <a href={detailLink(c.node.id)}>
                      WATCH · {nameOf(c.node)} · <i className={tone(c)}>{reason(c)}</i>
                    </a>
                  </span>
                ))}
                <span>SIGNAL · {phase}</span>
                <span>NODES · {all}</span>
                {loaded && (
                  <>
                    <span>THROUGHPUT · {net}</span>
                    <span>TRAFFIC · {bytes(both(total))}</span>
                  </>
                )}
                <span>ECHO · 60S</span>
              </Fragment>
            ))}
          </div>
        </div>
        <Corners prefix="nb" />
        <div className="nb-side nb-side-l">SYSTEM // NODE OBSERVATORY</div>
        <div className="nb-side nb-side-r">SIGNAL ARCHIVE // 0x4E4D</div>
        <div className="nb-main">
          <div className="nb-date">
            <b className="nx-day">{pad(today.getDate())}</b>
            <span>
              // <em>{pad(today.getMonth() + 1)}</em> / <em>{String(today.getFullYear()).slice(2)}</em>
            </span>
          </div>
          <div className="nb-kicker">
            <span>{s.site}</span>
            <i />
            {s.hero_subtitle}
          </div>
          <div className="nb-titlewrap">
            <div className="nb-title">{title}</div>
            {title === 'NANO MUSE' && (
              <ul className="nb-acro">
                {['Nodes', 'Uptime', 'Signal', 'Echo'].map((w) => (
                  <li key={w}>
                    <b>{w[0]}</b>
                    {w.slice(1)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="nb-stats">
            <div className="nb-stat">
              <small>ONLINE</small>
              <b className="hx-on">
                {loaded ? on : '--'}
                <span className="hx-u">/ {loaded ? count : '--'}</span>
              </b>
              <i className="hx-dots">
                <Dots nodes={nodes} />
              </i>
            </div>
            <div className={'nb-stat hx-watch ' + (first ? 'is-warn' : '')}>
              <small>WATCH</small>
              <b className="hx-w">
                {loaded ? watch.length : '--'}
                <span className="hx-u">台</span>
              </b>
              <em className="hx-sub hx-w-sub">{breakdown(props)}</em>
            </div>
            <div className="nb-stat hx-netc">
              <small>UP / DOWN</small>
              <b className="hx-net">
                <span className="hx-u hx-pre">↑</span>
                <Figure text={speed(rate.tx)} />
              </b>
              <em className="hx-sub hx-net-sub">↓ {speed(rate.rx)}</em>
            </div>
            <div className="nb-stat">
              <small>TRAFFIC</small>
              <b className="hx-tr">
                <Figure text={bytes(both(total))} />
              </b>
              <em className="hx-sub hx-tr-sub">{loaded && transfer}</em>
            </div>
          </div>
        </div>
        <a className="nb-foot nx-latest hx-latest" href={first ? detailLink(first.node.id) : '#/'}>
          <div className="nb-load">
            <span>▸▸ WATCH LIST · 待关注</span>
            <b className="hx-lt">{!loaded ? '--' : first ? watch.length + ' 台' : 'CLEAR'}</b>
          </div>
          <div className="nx-latest-t">
            <em className={'hx-tag ' + (first ? tone(first) : '')}>
              {first ? reason(first) : loaded ? 'OK' : '--'}
            </em>
            <span className="hx-lx">
              {!loaded
                ? '等待首帧节点数据'
                : first
                  ? nameOf(first.node)
                  : count
                    ? '全部节点正常'
                    : '尚未添加节点'}
            </span>
          </div>
          <div className="nb-bar">
            <i />
          </div>
        </a>
        <div className="nb-br">
          <div className="hx-phase">
            PHASE · <b>{phase}</b> · {loaded ? off : '--'} OFFLINE
          </div>
          <div className="hx-net2">{loaded ? net : 'AWAITING SIGNAL'}</div>
          <div className="hx-ver">
            NANOMUSE {s.version_tag} · <b>HUD</b>
          </div>
        </div>
      </div>
    </section>
  )
}

function Aurora() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')!,
      root = document.documentElement
    let visible = true
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      root.dataset.auroraVisible = String(visible)
    })
    io.observe(canvas.parentElement!)
    const timer = window.setInterval(() => {
      if (!visible || document.hidden) return
      const active = root.dataset.motion === 'on' && root.dataset.effects === 'on' && innerWidth > 680
      canvas.dataset.active = String(active)
      if (!active) return
      ctx.clearRect(0, 0, 64, 36)
      const t = performance.now() / 18000,
        style = getComputedStyle(root)
      ctx.globalAlpha = root.dataset.theme === 'dark' ? 0.2 : 0.13
      const glow = (x: number, y: number, r: number, key: string) => {
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, r)
        gradient.addColorStop(0, style.getPropertyValue(key).trim())
        gradient.addColorStop(1, 'transparent')
        ctx.fillStyle = gradient
        ctx.fillRect(0, 0, 64, 36)
      }
      glow(18 + Math.sin(t) * 12, 12 + Math.cos(t) * 8, 38, '--blue')
      glow(46 + Math.cos(t) * 10, 24 + Math.sin(t) * 7, 35, '--cyan')
    }, 250)
    return () => {
      clearInterval(timer)
      io.disconnect()
    }
  }, [])
  return <canvas ref={ref} width={64} height={36} className="surface-aurora" aria-hidden="true" />
}
const radial = (angle: number, r1: number, r2: number) => ({
  x1: 300 + r1 * Math.cos(angle),
  y1: 300 + r1 * Math.sin(angle),
  x2: 300 + r2 * Math.cos(angle),
  y2: 300 + r2 * Math.sin(angle),
})
function Stat({
  title,
  code,
  children,
  id,
  className = '',
  extra,
  tone = '',
}: {
  title: string
  code: string
  children: ReactNode
  id: string
  className?: string
  extra?: ReactNode
  tone?: string
}) {
  return (
    <div className={'hero-stat ' + tone} id={id + 'Cell'}>
      <span>
        <span className="zh">{title}</span>
        {code}
      </span>
      <b className={'num ' + className} id={id}>
        {children}
      </b>
      {extra}
    </div>
  )
}
export function Compact(props: Data & { read: Read; focus: () => void }) {
  const { settings: s, nodes, loaded, watch, read } = props
  const { on, count, awake, rate, total } = overview(nodes)
  const title = s.hero_title || s.site,
    cjk = /[\u3400-\u9fff]/.test(title)
  const packets = nodes.map((n) => read(query(n.id, 'resources', 24)))
  const slots = haloSlots(packets.flatMap((r) => (r.value ? [r.value] : []))),
    peak = Math.max(...slots.filter(known))
  const cpu = mean(nodes.filter((n) => reach(n)).map((n) => n.status.resources.cpu.total_pct))
  const video = (awake && s.bg_video_awake) || s.bg_video
  const movie = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const sync = () => {
      const el = movie.current
      if (!el) return
      if (document.hidden || document.documentElement.dataset.motion === 'off') el.pause()
      else void el.play().catch(() => {})
    }
    const obs = new MutationObserver(sync)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      obs.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [video])
  if (s.ui_skin === 'hud' && s.hero_style === 'big')
    return (
      <section className="observatory" aria-label="待关注节点">
        <div className="hero">
          <WatchStrip {...props} />
        </div>
      </section>
    )
  return (
    <section className="observatory" aria-label="观测站概览">
      <div className="hero">
        <div className="hero-copy">
          <div className="hero-signature">
            <i className="signature-star" />
            静默观测站
          </div>
          <div className="hero-title-lockup">
            <div className="hero-crest" dangerouslySetInnerHTML={{ __html: brandEmblem('hero') }} />
            <h1
              id="heroTitle"
              className={`${cjk ? 'cjk' : ''} ${needsSystemTitle(title) ? 'system-title' : ''} ${title.length > (cjk ? 6 : 10) ? 'long' : ''}`}
            >
              {title === 'NanoMuse' ? (
                <>
                  Nano<em>Muse</em>
                </>
              ) : (
                title
              )}
            </h1>
          </div>
          <div className="hero-sub" id="heroSub">
            {s.hero_subtitle}
          </div>
          <div className="telemetry" id="telemetry">
            <div className="telemetry-head">
              <span>CPU / 24H</span>
              <b>
                {packets.some((p) => p.busy && !p.value) ? (
                  <Loading />
                ) : known(peak) ? (
                  'PEAK ' + pct(peak)
                ) : (
                  '暂无历史数据'
                )}
              </b>
            </div>
            <ul className="halo-key">
              <li>
                <i className="k-wave" />
                <span>外圈频谱</span>
                <em>过去 24 小时 CPU · 每格 15 分钟</em>
              </li>
              <li>
                <i className="k-tick" />
                <span>节点刻度</span>
                <em>
                  {on} / {count} 在线
                </em>
              </li>
              <li>
                <i className="k-arc" />
                <span>内弧</span>
                <em>实时 CPU {pct(cpu)}</em>
              </li>
            </ul>
          </div>
        </div>
        <div className="hero-stats">
          <Stat
            id="rOn"
            title="在线节点"
            code="ONLINE"
            extra={
              <div className="hero-dots">
                <Dots nodes={nodes} />
              </div>
            }
          >
            {loaded ? on : '--'}
            <small>/ {count}</small>
          </Stat>
          <Stat
            id="rWatch"
            title="需关注"
            code="WATCH"
            tone={watch.length ? (watch[0].kind === 'offline' ? 'warn alert' : 'warn') : ''}
            extra={<em className="hero-stat-sub">{breakdown(props)}</em>}
          >
            {loaded ? watch.length : '--'}
          </Stat>
          <Stat id="rNet" className="net" title="实时吞吐" code="UP / DOWN">
            <span style={{ color: 'var(--blue)' }}>↑</span>
            {speed(rate.tx)}
            <br />
            <span style={{ color: 'var(--cyan)' }}>↓</span>
            {speed(rate.rx)}
          </Stat>
          <Stat
            id="rTraffic"
            title="累计传输"
            code="TRAFFIC"
            extra={
              <em className="hero-stat-sub">
                ↑ {bytes(total.tx)} · ↓ {bytes(total.rx)}
              </em>
            }
          >
            <Value text={bytes(both(total))} />
          </Stat>
        </div>
        <WatchStrip {...props} />
        <div className={'orbit' + (s.show_char === 'off' ? ' no-char' : '')} id="orbit">
          <Aurora />
          <div className="signal-scene">
            <svg className="nano-ripples" viewBox="0 0 600 420" preserveAspectRatio="none">
              {[0, 1, 2].map((i) => (
                <g key={i}>
                  <ellipse
                    cx="470"
                    cy="130"
                    rx="92"
                    ry="37"
                    transform="rotate(-22 470 130)"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth=".9"
                  />
                  <path d="M404 162 411 160m126-54 7-3" stroke="currentColor" strokeWidth="3" />
                </g>
              ))}
            </svg>
          </div>
          <svg id="haloSvg" className="halo" viewBox="0 0 600 600">
            <circle className="h-ring" cx={300} cy={300} r={150} />
            <g id="hArc">
              <circle className="h-arc" cx={300} cy={300} r={164} stroke="var(--line2)" />
              <circle
                className="h-arc"
                cx={300}
                cy={300}
                r={164}
                transform="rotate(-90 300 300)"
                strokeDasharray={`${(cpu ?? 0) * 10.304} 1031`}
                stroke={(cpu ?? 0) >= s.alert_cpu ? 'var(--coral)' : 'url(#gBlue)'}
              />
            </g>
            <g id="hTicks">
              {nodes.map((n, i) => (
                <line
                  key={n.id}
                  className="h-tick"
                  stroke={reach(n) == null ? 'var(--ink4)' : reach(n) ? 'var(--cyan)' : 'var(--coral)'}
                  {...radial(Math.PI * (0.75 + 1.5 * (count === 1 ? 0.5 : i / (count - 1))), 176, 192)}
                >
                  <title>{nameOf(n)}</title>
                </line>
              ))}
            </g>
            <g className="h-spin">
              <circle className="h-dash" cx={300} cy={300} r={204} />
              <circle className="h-sat" cx={300} cy={96} r={3} />
            </g>
            <circle className="h-ring" cx={300} cy={300} r={216} opacity=".8" />
            <g id="hWave" className="h-wave">
              {slots.map((v, i) => {
                const f = Math.sqrt((v ?? 0) / 100)
                return (
                  <line
                    key={i}
                    {...radial(((i + 0.5) * Math.PI) / 48 - Math.PI / 2, 224, v == null ? 226 : 228 + 54 * f)}
                    opacity={v == null ? 1 : 0.45 + 0.55 * f}
                    stroke={
                      v == null
                        ? 'var(--line)'
                        : v >= s.alert_cpu
                          ? 'var(--coral)'
                          : v >= s.alert_cpu * 0.75
                            ? 'var(--amber-fill)'
                            : 'url(#gBlue)'
                    }
                  />
                )
              })}
            </g>
            <g className="h-spin rev">
              <circle className="h-dash" cx={300} cy={300} r={290} />
              <circle className="h-sat" cx={300} cy={10} r={2.5} />
            </g>
          </svg>
          {s.show_char === 'on' && (
            <div className="portrait in" id="portrait">
              {video ? (
                <video ref={movie} src={video} muted loop playsInline style={{ opacity: s.bg_video_opacity }} />
              ) : (
                <img src={portrait(s, awake)} alt="NanoMuse 戴耳机静静聆听信号" decoding="async" />
              )}
            </div>
          )}
          <div className="phase">
            SIGNAL · <b>{awake ? 'RESONANCE' : 'LISTENING'}</b>{' '}
            <span className="zh">{awake ? '共鸣' : '聆听中'}</span>
          </div>
        </div>
      </div>
    </section>
  )
}

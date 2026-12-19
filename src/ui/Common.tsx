import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import type { Kind, Reading, RecordState, Server } from '../contract/bling'
import { detailLink } from '../contract/site'
import { nameOf, reach } from '../domain/signal'
import { parseTags, problem, rangeLabel, statusName } from '../art/format'
import { type Character, ATLASES, type Pose } from '../theatre/characters'

export function Loading({ large = false }: { large?: boolean }) {
  return <span className={'shimmer' + (large ? ' shimmer-lg' : '')} role="status" aria-label="加载中" />
}
export function Feedback<K extends Kind>({
  state,
  probe = false,
  small = false,
}: {
  state: RecordState<K>
  probe?: boolean
  small?: boolean
}) {
  if (!state.value && state.busy) return <Loading large={!small} />
  if (!state.value?.data.points.length)
    return <span className={small ? 'soft' : 'empty'}>{problem(state.issue, probe)}</span>
  return null
}
export function Indicator({ state }: { state: RecordState<Kind> }) {
  return state.value && (state.busy || state.issue) ? (
    <i
      className={`refresh-dot ${state.busy ? 'working' : 'stale'}`}
      aria-label={state.busy ? '更新中' : '保留上次记录'}
      title={state.issue ? '更新失败，保留上次记录' : undefined}
    />
  ) : null
}
export function Periods({
  choices,
  hours,
  onPick,
  id,
}: {
  choices: number[]
  hours: number
  onPick: (h: number) => void
  id?: string
}) {
  return (
    <div className="pills mono" id={id} aria-label="时间范围">
      {choices.map((h) => (
        <button
          key={h}
          className={h === hours ? 'on' : ''}
          data-h={h}
          aria-pressed={h === hours}
          onClick={() => onPick(h)}
        >
          {rangeLabel(h)}
        </button>
      ))}
    </div>
  )
}
export function Tags({ n }: { n: Server }) {
  return parseTags(n.metadata.tags).map(({ text, colors }, i) => (
    <span
      key={i}
      className={colors ? 'tag-c' : undefined}
      style={colors ? ({ '--tag-light': colors[0], '--tag-dark': colors[1] } as CSSProperties) : undefined}
    >
      {text}
    </span>
  ))
}
export const clamp = (v: Reading) => Math.max(0, Math.min(100, v ?? 0))
export function Thin({
  value,
  high = 90,
  warn = high * 0.75,
  kind,
  className = '',
}: {
  value: Reading
  high?: number
  warn?: number
  kind?: string
  className?: string
}) {
  return (
    <div className={'thin ' + className + (value == null ? ' no-value' : '')}>
      <i
        data-k={kind}
        className={value == null ? '' : value >= high ? 'h' : value >= warn ? 'w' : ''}
        style={{ width: clamp(value) + '%' }}
      />
    </div>
  )
}
export function Value({ text }: { text: string }) {
  const [value, unit] = text.split(' ')
  return (
    <>
      {value}
      {unit && <small>{unit}</small>}
    </>
  )
}
export function Dot({ node }: { node: Server }) {
  const v = reach(node)
  return <i title={statusName(v)} className={`dot${v === false ? ' off' : v == null ? ' unsure' : ''}`} />
}
export function RowLink({
  node,
  ping = false,
  children,
  title,
  className = '',
}: {
  node: Server
  ping?: boolean
  children: ReactNode
  title?: string
  className?: string
}) {
  const href = detailLink(node.id, ping)
  return (
    <tr
      data-href={href}
      title={title}
      className={className}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) location.hash = href
      }}
    >
      <td className="nm">
        <a href={href}>
          <Dot node={node} />
          {nameOf(node)}
        </a>
      </td>
      {children}
    </tr>
  )
}
export function Face({ person: c, pose }: { person: Character; pose?: Pose }) {
  const { art, scale } = ATLASES[c.atlas],
    [x, y, w, h] = c.frames[pose ?? 'idle']
  const [size, setSize] = useState<[number, number]>()
  const src = './scene-art/' + art + '.webp'
  useEffect(() => {
    const img = new Image()
    img.onload = () => setSize([img.naturalWidth, img.naturalHeight])
    img.src = src
    return () => {
      img.onload = null
    }
  }, [src])
  return size ? (
    <svg aria-hidden="true" viewBox={`${x * scale} ${y * scale} ${w * scale} ${(pose ? h : w) * scale}`}>
      <image href={src} width={size[0]} height={size[1]} />
    </svg>
  ) : (
    <Loading />
  )
}
export function HeaderArt() {
  return (
    <svg className="ph-art" viewBox="0 0 200 200" aria-hidden="true">
      <circle cx="100" cy="100" r="64" fill="none" stroke="var(--line)" />
      <circle
        cx="100"
        cy="100"
        r="50"
        fill="none"
        stroke="url(#gBlue)"
        strokeWidth="1.5"
        strokeDasharray="210 120"
        strokeLinecap="round"
        transform="rotate(-120 100 100)"
      />
      <circle cx="100" cy="100" r="30" fill="var(--blue-s)" />
      <circle cx="100" cy="100" r="5" fill="url(#gBlue)" />
      {Array.from({ length: 48 }, (_, i) => (
        <line
          key={i}
          x1="178"
          y1="100"
          x2={i % 4 ? 182 : 187}
          y2="100"
          stroke="var(--ink4)"
          opacity={i % 4 ? 0.5 : 0.9}
          transform={`rotate(${7.5 * i} 100 100)`}
        />
      ))}
      <g className="o-spin" style={{ transformOrigin: '100px 100px' }}>
        <circle cx="100" cy="6" r="3" className="o-sat" />
      </g>
    </svg>
  )
}
export function Heading({ children, en, sub }: { children: ReactNode; en: string; sub: ReactNode }) {
  return (
    <div className="ph ph-line">
      <div>
        <h1 className="cjk">{children}</h1>
        <span className="kicker">
          <i />
          {en}
        </span>
        <div className="sub">{sub}</div>
      </div>
      <HeaderArt />
    </div>
  )
}

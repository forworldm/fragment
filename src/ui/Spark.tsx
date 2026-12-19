import {
  type Read,
  query,
  type RecordState,
  type ResourcePoint,
  type Probe,
  type RateSample,
} from '../contract/bling'
import { heartbeat, probePeriod, runs, extent, known } from '../domain/timeline'
import { stats } from '../domain/signal'
import { ms, pct, time, problem } from '../art/format'
import { monotoneSegments } from '../art/smooth'
import { Loading } from './Common'

export function miniPath(points: [number, number][]) {
  if (points.length === 1) return `M${points[0].join(',')}h1`
  return (
    `M${points[0].join(',')}` +
    monotoneSegments(points)
      .map((c) => 'C' + c.slice(2).join(','))
      .join('')
  )
}
type Field = keyof ResourcePoint
export function LiveRate({
  state,
  samples,
  dir,
}: {
  state: RecordState<'resources'>
  samples: readonly RateSample[]
  dir: 'tx' | 'rx'
}) {
  if (state.busy && !state.value) return <Loading />
  const packet = state.value,
    now = Date.now(),
    meta = packet?.meta
  const start = meta?.from_ms ?? now - 600000,
    end = Math.max(now, meta?.to_ms ?? 0) + 1
  const field = dir === 'tx' ? 'tx_bytes_per_second' : 'rx_bytes_per_second'
  const historic = packet
    ? runs(
        packet.data.points.map((p) => [p.at_ms, p[field]]),
        packet.data.interval_seconds! * 1000,
        packet.meta,
      )
    : []
  const tail = runs(
    samples.map((s) => [s.received, s.rate[dir]]),
    60000,
    { from_ms: meta?.to_ms ?? start, to_ms: end, generated_at_ms: now },
  )
  const pieces = historic.concat(tail)
  const max = Math.max(8192, ...pieces.flat().map(([, v]) => v))
  const x = (t: number) => (120 * (t - start)) / (end - start)
  if (!pieces.length)
    return (
      <span className="soft" title={problem(state.issue)}>
        --
      </span>
    )
  return (
    <svg viewBox="0 0 120 14" preserveAspectRatio="none" aria-hidden="true">
      {pieces.map((part, i) => {
        const line = part.map(([t, v]) => [x(t), 13 - (11.5 * v) / max])
        const path = 'M' + line.map((p) => p.join(',')).join(' L')
        return (
          <g key={i}>
            <path className="pb-stroke" d={path + (part.length === 1 ? 'h-1' : '')} />
            <path className="pb-area" d={path + ` L${line.at(-1)![0]} 14 L${line[0][0]} 14Z`} />
          </g>
        )
      })}
    </svg>
  )
}
export function Spark({
  state,
  fields,
  area = true,
}: {
  state: RecordState<'resources'>
  fields: Field[]
  area?: boolean
}) {
  if (!state.value && state.busy) return <Loading />
  const packet = state.value
  const high =
    packet &&
    extent(
      packet.data.points.flatMap((p) => fields.map((k) => p[k])),
      true,
    )
  if (!packet || !known(high))
    return (
      <span className="soft" title={problem(state.issue)}>
        --
      </span>
    )
  const { meta, data } = packet
  const x = (t: number) => ((t - meta.from_ms) / (meta.to_ms - meta.from_ms)) * 200
  return (
    <svg viewBox="0 0 200 32" preserveAspectRatio="none" aria-hidden="true">
      {fields.map((k) => {
        const parts = runs(
          data.points.map((p) => [p.at_ms, p[k]]),
          data.interval_seconds! * 1000,
          meta,
        )
        const tone =
          k === 'tx_bytes_per_second'
            ? 'var(--blue)'
            : k === 'disk_percent'
              ? 'var(--disk)'
              : k === 'cpu_percent'
                ? 'var(--blue)'
                : 'var(--cyan)'
        return parts.map((line, i) => {
          const path = miniPath(line.map(([t, v]) => [x(t), 30 - (v * 28) / (high || 1)]))
          return (
            <g key={k + i} style={{ color: tone }}>
              {area && (
                <path
                  className="pb-area"
                  fill="currentColor"
                  fillOpacity={0.12}
                  d={path + ` L${x(line.at(-1)![0])} 32 L${x(line[0][0])} 32Z`}
                />
              )}
              <path
                className="pb-stroke"
                d={path}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.4}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )
        })
      })}
    </svg>
  )
}
export function Pulse({ state }: { state: RecordState<'probes'> }) {
  if (!state.value && state.busy) return <Loading />
  if (!state.value?.data.points.length)
    return (
      <span className="soft" title={problem(state.issue, true)}>
        {state.issue?.status === 503 ? '历史不可用' : '暂无样本'}
      </span>
    )
  const cells = heartbeat(state.value)
  return (
    <svg
      viewBox={`0 0 ${cells.length * 4} 24`}
      preserveAspectRatio="none"
      role="img"
      aria-label="最近 1 小时延迟与丢包"
    >
      {cells.map(({ at, quality: q, loss, v, height }, i) => (
        <path
          key={at}
          className={'echo-bars-' + q}
          d={
            q === 'missing'
              ? `M${4 * i + 1} 11h2v11h-2Z`
              : `M${4 * i + 2} ${q === 'lost' && v == null ? 19.8 : 22 - height * 22}V22`
          }
          strokeWidth={2.5}
        >
          <title>
            {time(at)} · {ms(v)} · 丢包 {pct(loss, 2)}
          </title>
        </path>
      ))}
    </svg>
  )
}
export function PingRow({ id, p, read, echo = false }: { id: string; p: Probe; read: Read; echo?: boolean }) {
  const { latency, loss } = stats(p)
  const state = read(query(id, 'probes', 1, p.target)),
    points = state.value?.data.points ?? []
  const h = probePeriod(points)
  const text = loss === 100 ? '全丢' : ms(latency),
    tone = loss == null ? '' : loss >= 5 ? 'bad' : loss > 0 ? 'warn' : ''
  const title = `${p.target} · ${time(p.timestamp)} · 成功均值 ${ms(latency)} · 丢包 ${pct(loss, 2)}\n1H 延迟桶均值 ${ms(h.average)} · 丢包率桶均值 ${pct(h.loss, 2)}`
  const trail = points.slice(-3),
    interval = state.value?.data.interval_seconds ?? 60
  const hint =
    trail.length === 3 &&
    trail.every((pt, i) => pt.packet_loss_percent === 100 && pt.at_ms === trail[0].at_ms + i * interval * 1000)
  return echo ? (
    <div className={`echo-target ${tone}`} title={title}>
      <span className="echo-target-name">{p.target}</span>
      <strong>{text}</strong>
      <span className="echo-loss">
        {pct(loss, 2)}
        <small>丢包</small>
      </span>
      <span className="echo-trend">
        <Pulse state={state} />
      </span>
      {hint && (
        <span className="echo-timeout-note">
          {h.loss != null && h.loss >= 95 ? '目标可能不回应 ping' : '最近连续丢包'}
        </span>
      )}
    </div>
  ) : (
    <div className={`pb-line ${tone}`} title={title}>
      <i>{p.target}</i>
      <b>{text}</b>
      <em>{pct(loss, 2)}</em>
      <span className="echo-trend pb-trend">
        <Pulse state={state} />
      </span>
    </div>
  )
}

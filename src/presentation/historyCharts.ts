import { axisTop, timeTicks } from '../chart/scale.ts'
import type { ChartBand, Series } from '../chart/types.ts'
import { DAY_MS, HOUR_MS } from '../config/constants.ts'
import { resolutionForSpan } from '../config/history.ts'
import { alignDailySeries, alignTimeSeries, cumulativeObserved, type AlignedSeries } from '../domain/series.ts'
import type {
  DailyTrafficData,
  HistoryEnvelope,
  LoadHistoryData,
  ProbeHistoryData,
  ResourceHistoryData,
  ResourceHistoryPoint,
  TrafficHistoryData,
} from '../types/api.ts'
import { clockFor, tickClock } from '../utils/datetime.ts'
import { formatMiB, formatWindow, rate } from '../utils/format.ts'
import { SERIES_PALETTE } from './tones.ts'

export type HistorySectionTab = 'all' | 'traffic' | 'resources' | 'probes' | 'availability'
export type TrafficChartMode = 'step' | 'bar' | 'cum'

export interface LoadHistoryItem {
  periodMs: number
  env: HistoryEnvelope<LoadHistoryData>
}

export type ProbeHistoryResult =
  | { status: 'loading' }
  | { status: 'ok', env: HistoryEnvelope<ProbeHistoryData> }
  | { status: 'not_found' }
  | { status: 'error', message: string }

// ---- Shared chart value/axis formatters ----
export const fmtPct = (v: number): string => `${Number(v.toFixed(1))}%`
export const fmtPctAxis = (v: number): string => `${Math.round(v)}%`
export const fmtRate = (v: number): string => rate(v)
export const fmtRateAxis = (v: number): string => rate(v).replace('.0', '')
export const fmtCount = (v: number): string => String(Math.round(v))
export const fmtLoad = (v: number): string => v.toFixed(2)
export const fmtMs = (v: number): string => `${Number(v.toFixed(1))}ms`
export const fmtMsAxis = (v: number): string => `${Math.round(v)}ms`
export const fmtMiB = (v: number): string => formatMiB(v, false)
export const fmtMiBAxis = (v: number): string => formatMiB(v, true)

export interface SeriesBundle {
  series: Series[]
  top: number
}

const finiteMax = (lists: readonly (readonly (number | null)[])[]): number => {
  let max = 0
  for (const list of lists) {
    for (const v of list) {
      if (v !== null && v > max) max = v
    }
  }
  return max
}

export function buildResourceCharts(env: HistoryEnvelope<ResourceHistoryData> | null, hours: number) {
  const aligned: AlignedSeries<ResourceHistoryPoint> | null = env
    ? alignTimeSeries(env.data.points, env.data.interval_seconds, env.meta)
    : null
  const pts = aligned?.points ?? []
  const ticks = aligned ? timeTicks(aligned.fromMs, aligned.toMs, 5) : []

  const cpuValues = pts.map(p => p?.cpu_percent ?? null)
  const rx = pts.map(p => p?.rx_bytes_per_second ?? null)
  const tx = pts.map(p => p?.tx_bytes_per_second ?? null)
  const procs = pts.map(p => p?.processes ?? null)
  const threads = pts.map(p => p?.threads ?? null)

  return {
    aligned,
    ticks,
    xFmt: clockFor(hours),
    tickFmt: tickClock(ticks, hours),
    cpu: { series: [{ name: 'CPU', color: '--green', values: cpuValues }], top: axisTop(finiteMax([cpuValues]), 20, 10, 100) } satisfies SeriesBundle,
    mem: { series: [{ name: '内存', color: '--blue', values: pts.map(p => p?.memory_percent ?? null) }], top: 100 } satisfies SeriesBundle,
    disk: { series: [{ name: '磁盘', color: '--yellow', values: pts.map(p => p?.disk_percent ?? null) }], top: 100 } satisfies SeriesBundle,
    net: {
      series: [
        { name: '接收 RX', color: '--green', values: rx },
        { name: '发送 TX', color: '--blue', values: tx },
      ],
      top: axisTop(finiteMax([rx, tx]), 1024 * 16, 1024),
    } satisfies SeriesBundle,
    tasks: {
      series: [
        { name: '进程', color: '--yellow', values: procs },
        { name: '线程', color: '--purple', values: threads },
      ],
      top: axisTop(finiteMax([procs, threads]), 20),
    } satisfies SeriesBundle,
  }
}

export function buildConnectionChart(pts: readonly (ResourceHistoryPoint | null)[], split: boolean): SeriesBundle {
  const add = (a: number | null | undefined, b: number | null | undefined) =>
    a == null && b == null ? null : (a ?? 0) + (b ?? 0)
  const series: Series[] = split
    ? [
        { name: 'IPv4 TCP', color: '--green', values: pts.map(p => p?.ipv4_tcp ?? null) },
        { name: 'IPv6 TCP', color: '--purple', values: pts.map(p => p?.ipv6_tcp ?? null) },
        { name: 'IPv4 UDP', color: '--blue', values: pts.map(p => p?.ipv4_udp ?? null) },
        { name: 'IPv6 UDP', color: '--yellow', values: pts.map(p => p?.ipv6_udp ?? null) },
      ]
    : [
        { name: 'TCP (v4+v6)', color: '--green', values: pts.map(p => p ? add(p.ipv4_tcp, p.ipv6_tcp) : null) },
        { name: 'UDP (v4+v6)', color: '--blue', values: pts.map(p => p ? add(p.ipv4_udp, p.ipv6_udp) : null) },
      ]
  return { series, top: axisTop(finiteMax(series.map(s => s.values)), 20) }
}

export function buildLoadChart(items: readonly LoadHistoryItem[], hours: number) {
  const first = items[0]
  if (!first) return null
  const baseMeta = first.env.meta
  const step = first.env.data.interval_seconds
  let observed = 0
  let times: number[] = []
  const series: Series[] = items.map((item, i) => {
    const aligned = alignTimeSeries(item.env.data.points, step, baseMeta)
    if (!times.length) times = aligned.times
    observed = Math.max(observed, aligned.observedCount)
    return {
      name: formatWindow(item.periodMs, true),
      color: SERIES_PALETTE[i % SERIES_PALETTE.length]!,
      values: aligned.points.map(p => p?.load ?? null),
    }
  })
  const ticks = timeTicks(baseMeta.from_ms, baseMeta.to_ms, 5)
  return {
    times,
    fromMs: baseMeta.from_ms,
    toMs: baseMeta.to_ms,
    stepMs: step * 1000,
    observed,
    series,
    top: axisTop(finiteMax(series.map(s => s.values)), 1),
    ticks,
    tickFmt: tickClock(ticks, hours),
  }
}

export function buildTrafficView(
  rxRaw: (number | null)[],
  txRaw: (number | null)[],
  mode: TrafficChartMode,
) {
  let sumRx = 0
  let sumTx = 0
  let peak = 0
  for (let i = 0; i < rxRaw.length; i++) {
    const r = rxRaw[i]
    const t = txRaw[i]
    if (r !== null && r !== undefined) sumRx += r
    if (t !== null && t !== undefined) sumTx += t
    if (r != null || t != null) peak = Math.max(peak, (r ?? 0) + (t ?? 0))
  }
  const rx = mode === 'cum' ? cumulativeObserved(rxRaw) : rxRaw
  const tx = mode === 'cum' ? cumulativeObserved(txRaw) : txRaw
  const max = mode === 'bar'
    ? finiteMax([rx.map((r, i) => (r ?? 0) + (tx[i] ?? 0))])
    : finiteMax([rx, tx])
  return {
    series: [
      { name: mode === 'cum' ? '累计接收' : '接收 RX', color: '--green', values: rx },
      { name: mode === 'cum' ? '累计发送' : '发送 TX', color: '--blue', values: tx },
    ] as Series[],
    top: axisTop(max, 1, max >= 1024 ? 1024 : 10),
    sumRx,
    sumTx,
    peak,
  }
}

export function buildTrafficChart(
  env: HistoryEnvelope<TrafficHistoryData> | null,
  mode: TrafficChartMode,
  hours: number,
) {
  if (!env) return null
  const aligned = alignTimeSeries(env.data.points, env.data.interval_seconds || 180, env.meta)
  const rx = aligned.points.map(p => p?.rx_mib ?? null)
  const tx = aligned.points.map(p => p?.tx_mib ?? null)
  const view = buildTrafficView(rx, tx, mode)
  const ticks = timeTicks(aligned.fromMs, aligned.toMs, 5)
  return {
    aligned,
    ...view,
    ticks,
    xFmt: clockFor(hours),
    tickFmt: tickClock(ticks, hours),
  }
}

export function buildDailyTrafficChart(
  env: HistoryEnvelope<DailyTrafficData> | null,
  mode: TrafficChartMode,
  timezoneOffsetMs: number,
) {
  if (!env) return null
  const aligned = alignDailySeries(env.data.points, env.meta, timezoneOffsetMs)
  const rx = aligned.points.map(p => p?.rx_mib ?? null)
  const tx = aligned.points.map(p => p?.tx_mib ?? null)
  const view = buildTrafficView(rx, tx, mode)
  // `aligned.toMs` is the exclusive end of the last day bucket; keep ticks on actual included days.
  const ticks = timeTicks(aligned.fromMs, Math.max(aligned.fromMs, aligned.toMs - DAY_MS), 5, true)
  return { aligned, ...view, ticks }
}

export interface ProbeChartEntry {
  target: string
  color: string
  status: ProbeHistoryResult['status']
  error: string
  values: (number | null)[]
  min: (number | null)[]
  max: (number | null)[]
  notes: (string | null)[]
  lossValues: (number | null)[]
  avg: number | null
  avgLoss: number | null
  avgStd: number | null
  observed: number
}

export function buildMergedProbes(
  targets: readonly string[],
  results: ReadonlyMap<string, ProbeHistoryResult>,
  hidden: ReadonlySet<string>,
  showBand: boolean,
  hours: number,
) {
  const firstOk = targets
    .map(t => results.get(t))
    .find((r): r is { status: 'ok', env: HistoryEnvelope<ProbeHistoryData> } => r?.status === 'ok')
  const meta = firstOk?.env.meta ?? null
  const stepSec = firstOk?.env.data.interval_seconds ?? resolutionForSpan(hours * HOUR_MS)
  const baseAligned = meta ? alignTimeSeries([], stepSec, meta) : null

  const entries: ProbeChartEntry[] = targets.map((target, i) => {
    const color = SERIES_PALETTE[i % SERIES_PALETTE.length]!
    const res = results.get(target) ?? { status: 'loading' as const }
    if (res.status !== 'ok' || !meta) {
      return {
        target,
        color,
        status: res.status,
        error: res.status === 'error' ? res.message : '',
        values: [],
        min: [],
        max: [],
        notes: [],
        lossValues: [],
        avg: null,
        avgLoss: null,
        avgStd: null,
        observed: 0,
      }
    }
    const aligned = alignTimeSeries(res.env.data.points, stepSec, meta)
    const values = aligned.points.map(p => p?.latency_ms ?? null)
    const min = aligned.points.map(p => p?.min_latency_ms ?? null)
    const max = aligned.points.map(p => p?.max_latency_ms ?? null)
    const notes = aligned.points.map((p) => {
      if (!p) return null
      if (p.latency_ms === null && p.packet_loss_percent === 100) return '100% 丢包'
      const bits: string[] = []
      if (p.min_latency_ms !== null && p.max_latency_ms !== null) {
        bits.push(`${Math.round(p.min_latency_ms)}–${Math.round(p.max_latency_ms)}ms`)
      }
      if (p.latency_variance_ms2 !== null && p.latency_variance_ms2 >= 0) {
        bits.push(`σ${Math.sqrt(p.latency_variance_ms2).toFixed(1)}`)
      }
      return bits.length ? `(${bits.join(' ')})` : null
    })
    const lossValues = aligned.points.map(p =>
      p && typeof p.packet_loss_percent === 'number' && Number.isFinite(p.packet_loss_percent)
        ? Math.min(100, Math.max(0, p.packet_loss_percent))
        : null)
    const okLat = values.filter((v): v is number => v !== null)
    const okLoss = lossValues.filter((v): v is number => v !== null)
    const okStd = aligned.points
      .map(p => p?.latency_variance_ms2)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
      .map(Math.sqrt)
    return {
      target,
      color,
      status: 'ok',
      error: '',
      values,
      min,
      max,
      notes,
      lossValues,
      avg: okLat.length ? okLat.reduce((a, b) => a + b, 0) / okLat.length : null,
      avgLoss: okLoss.length ? okLoss.reduce((a, b) => a + b, 0) / okLoss.length : null,
      avgStd: okStd.length ? okStd.reduce((a, b) => a + b, 0) / okStd.length : null,
      observed: aligned.observedCount,
    }
  })

  const shown = entries.filter(e => e.status === 'ok' && !hidden.has(e.target))
  const bands: ChartBand[] = showBand ? shown.map(e => ({ min: e.min, max: e.max, color: e.color })) : []
  const maxLat = finiteMax(shown.flatMap(e => (showBand ? [e.values, e.max] : [e.values])))
  const ticks = meta ? timeTicks(meta.from_ms, meta.to_ms, 5) : []
  const latencySeries: Series[] = shown.map(e => ({ name: e.target, color: e.color, values: e.values, notes: e.notes }))
  const lossSeries: Series[] = shown.map(e => ({ name: e.target, color: e.color, values: e.lossValues }))

  return {
    entries,
    shown,
    bands,
    latencySeries,
    lossSeries,
    times: baseAligned?.times ?? [],
    fromMs: meta?.from_ms ?? 0,
    toMs: meta?.to_ms ?? 1,
    stepMs: stepSec * 1000,
    top: axisTop(maxLat, 50),
    ticks,
    xFmt: clockFor(hours),
    tickFmt: tickClock(ticks, hours),
    hasAnyOk: Boolean(firstOk),
    hasAnyObserved: entries.some(e => e.observed > 0),
    anyLoading: entries.some(e => e.status === 'loading'),
    allError: entries.length > 0 && entries.every(e => e.status === 'error') ? entries[0]!.error : '',
  }
}

export type MergedProbesView = ReturnType<typeof buildMergedProbes>

export function singleProbeTop(entry: Pick<ProbeChartEntry, 'values' | 'max'>): number {
  return axisTop(finiteMax([entry.values, entry.max]), 40)
}

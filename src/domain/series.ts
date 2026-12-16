import {
  AVAIL_FULL_PCT,
  AVAIL_GOOD_PCT,
  AVAIL_WARN_PCT,
  DAY_MS,
  MAX_DAILY_BUCKETS,
  MAX_SERIES_BUCKETS,
  SPARK_COUNT,
} from '../config/constants.ts'
import type { AvailabilityPoint, DailyTrafficPoint, HistoryMeta, ProbeHistoryPoint } from '../types/api.ts'

export interface AlignedSeries<T> {
  /** Bucket start timestamps (epoch ms), evenly spaced by `stepMs`. */
  times: number[]
  /** One slot per bucket; `null` indicates an omitted/missing bucket (NEVER zero-filled). */
  points: (T | null)[]
  fromMs: number
  toMs: number
  stepMs: number
  observedCount: number
}

/**
 * Align sparse `at_ms` buckets to `[meta.from_ms, meta.to_ms)` using `intervalSeconds`.
 * When `meta.from_ms >= meta.to_ms` (e.g. request only covered an unfinished bucket),
 * returns an empty aligned series.
 */
export function alignTimeSeries<T extends { at_ms: number }>(
  rawPoints: readonly T[],
  intervalSeconds: number,
  meta: Pick<HistoryMeta, 'from_ms' | 'to_ms'>,
): AlignedSeries<T> {
  const stepMs = Math.max(1000, Math.round(intervalSeconds * 1000))
  const fromMs = meta.from_ms
  const toMs = meta.to_ms
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    return { times: [], points: [], fromMs, toMs, stepMs, observedCount: 0 }
  }
  const count = Math.round((toMs - fromMs) / stepMs)
  if (count <= 0 || count > MAX_SERIES_BUCKETS) {
    // Fallback for unexpectedly dense ranges: keep raw sorted points and break on stepMs gaps.
    const sorted = [...rawPoints].sort((a, b) => a.at_ms - b.at_ms)
    return {
      times: sorted.map(p => p.at_ms),
      points: sorted,
      fromMs,
      toMs,
      stepMs,
      observedCount: sorted.length,
    }
  }

  const times = new Array<number>(count)
  const points = new Array<T | null>(count).fill(null)
  for (let i = 0; i < count; i++) times[i] = fromMs + i * stepMs

  let observedCount = 0
  for (const p of rawPoints) {
    const idx = Math.round((p.at_ms - fromMs) / stepMs)
    if (idx < 0 || idx >= count) continue
    if (points[idx] === null) observedCount++
    points[idx] = p
  }
  return { times, points, fromMs, toMs, stepMs, observedCount }
}

export interface AlignedDailySeries extends AlignedSeries<DailyTrafficPoint> {
  /** `YYYY-MM-DD` label for each slot (node calendar day). */
  days: string[]
}

/**
 * Align `traffic/days` points (`YYYY-MM-DD` in the node's calendar day).
 * Uses `meta.from_ms`/`meta.to_ms` shifted by the node's `timezone_offset_ms`,
 * always expanding to include the first and last returned `day`.
 */
export function alignDailySeries(
  rawPoints: readonly DailyTrafficPoint[],
  meta: Pick<HistoryMeta, 'from_ms' | 'to_ms'>,
  timezoneOffsetMs = 0,
): AlignedDailySeries {
  if (!Number.isFinite(meta.from_ms) || !Number.isFinite(meta.to_ms) || (meta.to_ms <= meta.from_ms && !rawPoints.length)) {
    return { times: [], points: [], days: [], fromMs: meta.from_ms, toMs: meta.to_ms, stepMs: DAY_MS, observedCount: 0 }
  }
  const offset = Number.isFinite(timezoneOffsetMs) ? timezoneOffsetMs : 0
  const midnight = (ms: number) => Math.round((ms + offset) / DAY_MS) * DAY_MS
  let start = midnight(meta.from_ms)
  let end = midnight(meta.to_ms)

  const parsed = rawPoints
    .map(p => ({ p, t: Date.parse(`${p.day}T00:00:00Z`) }))
    .filter(x => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)

  if (parsed.length) {
    start = Math.min(start, parsed[0]!.t)
    end = Math.max(end, parsed.at(-1)!.t + DAY_MS)
  }
  const count = Math.min(MAX_DAILY_BUCKETS, Math.max(0, Math.round((end - start) / DAY_MS)))
  const times = new Array<number>(count)
  const days = new Array<string>(count)
  const points = new Array<DailyTrafficPoint | null>(count).fill(null)
  for (let i = 0; i < count; i++) {
    const t = start + i * DAY_MS
    times[i] = t
    days[i] = new Date(t).toISOString().slice(0, 10)
  }
  let observedCount = 0
  for (const { p, t } of parsed) {
    const idx = Math.round((t - start) / DAY_MS)
    if (idx < 0 || idx >= count) continue
    if (points[idx] === null) observedCount++
    points[idx] = p
  }
  return { times, points, days, fromMs: start, toMs: end, stepMs: DAY_MS, observedCount }
}

/**
 * Cumulative sum over observed buckets only.
 * Missing buckets stay `null` so gaps remain visually distinct instead of claiming zero usage.
 */
export function cumulativeObserved(values: readonly (number | null)[]): (number | null)[] {
  let acc = 0
  return values.map((v) => {
    if (v === null || !Number.isFinite(v)) return null
    acc += v
    return Number(acc.toFixed(2))
  })
}

export type SparkSample =
  | { kind: 'ok', atMs: number, latencyMs: number, lossPct: number | null }
  | { kind: 'loss', atMs: number, lossPct: number }
  | { kind: 'gap', atMs: number }

export type SparkEntry =
  | { state: 'ok', samples: SparkSample[] }
  | { state: 'not_found' }
  | { state: 'empty' }

/** Keyed by `${nodeId}\0${target}` so IDs containing `/` or `:` never collide. */
export const sparkKey = (nodeId: string, target: string): string => `${nodeId}\0${target}`

/**
 * Build the latest `count` 1-minute pixel-strip slots from a probe history response,
 * strictly separating valid latency, 100% loss (timeout), and omitted buckets (gap).
 */
export function buildSparkBuckets(
  rawPoints: readonly ProbeHistoryPoint[],
  intervalSeconds: number,
  meta: Pick<HistoryMeta, 'from_ms' | 'to_ms'>,
  count = SPARK_COUNT,
): SparkSample[] {
  const aligned = alignTimeSeries(rawPoints, intervalSeconds, meta)
  if (!aligned.times.length) return []
  const start = Math.max(0, aligned.times.length - count)
  const out: SparkSample[] = []
  for (let i = start; i < aligned.times.length; i++) {
    const atMs = aligned.times[i]!
    const p = aligned.points[i]
    if (!p) {
      out.push({ kind: 'gap', atMs })
    }
    else if (typeof p.latency_ms === 'number' && Number.isFinite(p.latency_ms)) {
      out.push({
        kind: 'ok',
        atMs,
        latencyMs: p.latency_ms,
        lossPct: typeof p.packet_loss_percent === 'number' && Number.isFinite(p.packet_loss_percent) ? p.packet_loss_percent : null,
      })
    }
    else if (typeof p.packet_loss_percent === 'number' && p.packet_loss_percent >= 100) {
      out.push({ kind: 'loss', atMs, lossPct: 100 })
    }
    else {
      out.push({ kind: 'gap', atMs })
    }
  }
  return out
}

export type AvailabilityTone = 'full' | 'good' | 'warn' | 'bad' | 'none'

export function availabilityTone(value: number | null): AvailabilityTone {
  if (value === null || !Number.isFinite(value)) return 'none'
  if (value >= AVAIL_FULL_PCT) return 'full'
  if (value >= AVAIL_GOOD_PCT) return 'good'
  if (value >= AVAIL_WARN_PCT) return 'warn'
  return 'bad'
}

export interface AvailabilitySummary {
  total: number
  known: number
  nullDays: number
  avg: number | null
}

/** Excludes `null` days (ambiguous between no observation and zero online time). */
export function summarizeAvailability(points: readonly AvailabilityPoint[]): AvailabilitySummary {
  const known = points
    .map(p => p.online_percent)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return {
    total: points.length,
    known: known.length,
    nullDays: points.length - known.length,
    avg: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
  }
}

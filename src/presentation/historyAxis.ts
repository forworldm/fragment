import { alignTimeSeries, type AlignedSeries } from '../domain/series.ts'
import type { HistoryEnvelope } from '../types/api.ts'

export interface HistoryAxis {
  fromMs: number
  toMs: number
  intervalSeconds: number
}

export type HistoryAxisCandidate = HistoryEnvelope<{ interval_seconds: number }>

export const axisFromEnvelope = (env: HistoryAxisCandidate): HistoryAxis => ({
  fromMs: env.meta.from_ms,
  toMs: env.meta.to_ms,
  intervalSeconds: env.data.interval_seconds,
})

export const isAxisShifted = (env: HistoryAxisCandidate, axis: HistoryAxis): boolean =>
  axis.fromMs !== env.meta.from_ms
  || axis.toMs !== env.meta.to_ms
  || axis.intervalSeconds !== env.data.interval_seconds

export function alignPointsToAxis<T extends { at_ms: number }>(
  rawPoints: readonly T[],
  axis: HistoryAxis,
  sourceIntervalSeconds: number,
): AlignedSeries<T> {
  // Incompatible resolutions leave the shared grid empty; never invent a resampling or a private axis.
  // Drop points outside `[fromMs, toMs)` before rounding so adjacent old buckets cannot snap into view.
  const clipped = sourceIntervalSeconds === axis.intervalSeconds
    ? rawPoints.filter(p => p.at_ms >= axis.fromMs && p.at_ms < axis.toMs)
    : []
  return alignTimeSeries(clipped, axis.intervalSeconds, { from_ms: axis.fromMs, to_ms: axis.toMs })
}

/**
 * Pick the newest valid `[from_ms, to_ms)` axis across envelopes that share a linked cursor
 * (resources, load windows, and active probes).
 */
export function resolveSharedHistoryAxis(
  candidates: readonly (HistoryAxisCandidate | null | undefined)[],
  expectedIntervalSeconds?: number,
): HistoryAxis | null {
  let best: { axis: HistoryAxis, generatedAt: number } | null = null
  for (const env of candidates) {
    if (!env) continue
    const { from_ms: fromMs, to_ms: toMs, generated_at_ms: gen } = env.meta
    const intervalSeconds = env.data.interval_seconds
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) continue
    if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) continue
    if (expectedIntervalSeconds !== undefined && intervalSeconds !== expectedIntervalSeconds) continue
    const generatedAt = Number.isFinite(gen) ? gen : -Infinity
    const isNewer = !best || toMs > best.axis.toMs || (toMs === best.axis.toMs && (fromMs > best.axis.fromMs || (fromMs === best.axis.fromMs && generatedAt > best.generatedAt)))
    if (isNewer) {
      best = { axis: { fromMs, toMs, intervalSeconds }, generatedAt }
    }
  }
  return best?.axis ?? null
}

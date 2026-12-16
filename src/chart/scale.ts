import { MINUTE_MS } from '../config/constants.ts'
import type { XAxisLabel, YAxisLabel } from './types.ts'

const DAY_MIN = 1440
const TICK_STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720,
  DAY_MIN, 2 * DAY_MIN, 3 * DAY_MIN, 7 * DAY_MIN, 14 * DAY_MIN,
  30 * DAY_MIN, 60 * DAY_MIN, 90 * DAY_MIN, 120 * DAY_MIN,
].map(m => m * MINUTE_MS)

/** Ticks on round clock values (local or UTC midnight phase). */
export function timeTicks(from: number, to: number, count = 5, utc = false): number[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return []
  const step = TICK_STEPS.find(s => (to - from) / s <= count) ?? TICK_STEPS.at(-1)!
  const zone = utc ? 0 : new Date(from).getTimezoneOffset() * MINUTE_MS
  const ticks: number[] = []
  for (let t = Math.ceil((from - zone) / step) * step + zone; t <= to; t += step) {
    ticks.push(t)
  }
  return ticks
}

const LADDER: Record<10 | 1024, readonly number[]> = {
  10: [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10],
  1024: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024],
}

/** Zero-anchored axis top whose quarters are clean round numbers. */
export function axisTop(max: number, floor: number, base: 10 | 1024 = 10, cap = Infinity): number {
  const safeMax = Number.isFinite(max) ? max : 0
  const target = Math.min(cap, Math.max(safeMax, floor)) / 4
  if (target <= 0) return floor
  const scale = base ** Math.floor(Math.log(target) / Math.log(base))
  const step = LADDER[base].map(m => m * scale).find(n => n >= target)
  return Math.min(cap, (step ?? target) * 4)
}

export function resolveChartDomain(
  times: readonly number[],
  domainFrom?: number,
  domainTo?: number,
  stepMs?: number,
): { from: number, to: number } {
  const from = domainFrom ?? times[0] ?? 0
  if (domainTo !== undefined && domainTo > from) return { from, to: domainTo }
  const last = times.at(-1)
  if (last !== undefined && last > from) return { from, to: last }
  return { from, to: from + (stepMs ?? 1) }
}

export function computeMaxGap(times: readonly number[], stepMs?: number): number {
  if (stepMs && stepMs > 0) return stepMs * 1.5
  const deltas = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b)
  return (deltas[deltas.length >> 1] ?? Infinity) * 2.5
}

/** Binary search for the index in ascending `times` closest to `ms`. */
export function nearestTimeIndex(times: readonly number[], ms: number): number {
  let lo = 0
  let hi = times.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid]! < ms) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && ms - times[lo - 1]! < times[lo]! - ms) lo--
  return lo
}

export function hoverPercent(time: number, from: number, to: number): number {
  return Math.max(0, Math.min(100, ((time - from) / ((to - from) || 1)) * 100))
}

export function buildYLabels(top: number, format: (v: number) => string): YAxisLabel[] {
  return [1, 0.75, 0.5, 0.25, 0].map(f => ({ f, text: format(top * f) }))
}

export function widestYLabel(labels: readonly YAxisLabel[]): string {
  return labels.reduce((best, l) => l.text.length > best.length ? l.text : best, '100%')
}

export function buildXLabels(
  ticks: readonly number[] | undefined,
  from: number,
  to: number,
  format?: (ms: number) => string,
): XAxisLabel[] {
  const span = (to - from) || 1
  return (ticks ?? [])
    .map(t => ({
      left: ((t - from) / span) * 100,
      text: format?.(t) ?? '',
    }))
    .filter(item => item.left >= 0 && item.left <= 100)
}

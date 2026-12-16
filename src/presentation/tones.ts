import { SPARK_CAP_MS, USAGE_DANGER_PCT } from '../config/constants.ts'
import { latencyTone, type LatencyTone } from '../domain/probes.ts'
import type { SparkSample } from '../domain/series.ts'
import { formatLoss, formatMs } from '../utils/format.ts'

export const SERIES_PALETTE = ['--green', '--blue', '--yellow', '--purple', '--red'] as const

const LATENCY_TONE_COLORS: Record<LatencyTone, string> = {
  fast: 'var(--green)',
  medium: 'var(--yellow)',
  slow: 'var(--red)',
  timeout: 'var(--red)',
  unknown: 'var(--muted)',
}

export function latencyToneColor(tone: LatencyTone): string {
  return LATENCY_TONE_COLORS[tone]
}

/** Shared latency color tiers matching Theme-Pixel. */
export function latencyColor(ms: number | null, isTimeout = false): string {
  return LATENCY_TONE_COLORS[latencyTone(ms, isTimeout)]
}

export function quotaBarColor(percent: number | null): string {
  return percent !== null && percent >= USAGE_DANGER_PCT ? 'var(--red)' : 'var(--purple)'
}

export function tagColor(tag: string): string {
  let h = 0
  for (const c of tag) h = (h * 31 + c.codePointAt(0)!) >>> 0
  return `var(${SERIES_PALETTE[h % SERIES_PALETTE.length]})`
}

/** Bar height in 2px steps (6 levels), capped at 300 ms so one slow route doesn't flatten peers. */
export function sparkBarHeight(s: SparkSample): number {
  if (s.kind === 'loss') return 100
  if (s.kind === 'gap') return 17
  return Math.max(17, Math.min(100, Math.ceil((s.latencyMs / SPARK_CAP_MS) * 6) * (100 / 6)))
}

export function sparkBarColor(s: SparkSample): string {
  if (s.kind === 'loss') return 'var(--red)'
  if (s.kind === 'gap') return 'var(--track)'
  return latencyColor(s.latencyMs)
}

export function sparkRangePct(v: number | null): number {
  if (v === null) return 0
  return Math.max(0, Math.min(100, (v / SPARK_CAP_MS) * 100))
}

export function sparkSampleText(s: SparkSample): string {
  if (s.kind === 'gap') return '无采样'
  if (s.kind === 'loss') return '100% 丢包'
  const loss = s.lossPct !== null && s.lossPct > 0 ? ` · 丢包 ${formatLoss(s.lossPct)}` : ''
  return `${formatMs(s.latencyMs, 1)}${loss}`
}

import { USAGE_DANGER_PCT, USAGE_WARN_PCT } from '../config/constants.ts'
import type { BarSegment } from './types.ts'

export function defaultBarColor(clampedPct: number): string {
  if (clampedPct >= USAGE_DANGER_PCT) return 'var(--red)'
  if (clampedPct >= USAGE_WARN_PCT) return 'var(--yellow)'
  return 'var(--green)'
}

/**
 * Compute the fill color for each pixel cell of a `PixelBar` (`undefined` = unlit).
 * Uses largest-remainder allocation when stacked `segments` are supplied.
 */
export function computeBarCells(
  value: number | null,
  cells: number,
  color?: string,
  segments?: readonly BarSegment[],
): (string | undefined)[] {
  if (value === null || !Number.isFinite(value)) {
    return Array.from({ length: cells }, () => undefined)
  }
  const clamped = Math.max(0, Math.min(100, value))
  const tone = color ?? defaultBarColor(clamped)
  const totalLit = Math.min(cells, Math.ceil((clamped / 100) * cells))
  const segs = segments?.filter(s => Number.isFinite(s.value) && s.value > 0)
  if (!segs?.length || totalLit === 0) {
    return Array.from({ length: cells }, (_, i) => i < totalLit ? tone : undefined)
  }

  const segSum = segs.reduce((a, b) => a + b.value, 0)
  const out: (string | undefined)[] = Array.from({ length: cells }, () => undefined)
  if (segSum <= 0) return out

  const raw = segs.map(s => (s.value / segSum) * totalLit)
  const counts = raw.map(r => Math.floor(r))
  const rem = totalLit - counts.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, frac: r - counts[i]! })).sort((a, b) => b.frac - a.frac)
  for (let k = 0; k < rem; k++) {
    const pick = order[k % order.length]
    if (pick) counts[pick.i] = (counts[pick.i] ?? 0) + 1
  }
  let cursor = 0
  segs.forEach((s, idx) => {
    const c = counts[idx] ?? 0
    for (let j = 0; j < c && cursor < cells; j++) out[cursor++] = s.color
  })
  return out
}

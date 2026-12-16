import {
  DEFAULT_PROBE_LIMIT,
  LATENCY_FAST_MS,
  LATENCY_MEDIUM_MS,
  LOSS_DANGER_PCT,
  LOSS_WARN_PCT,
} from '../config/constants.ts'
import type { BlingNode, PingProbe } from '../types/api.ts'

export type LossTone = 'ok' | 'warn' | 'danger' | 'unknown'
export type LatencyTone = 'fast' | 'medium' | 'slow' | 'timeout' | 'unknown'

export interface ProbeSummary {
  target: string
  /** Mean of successful pings; null when `ping_count - loss_count <= 0`. */
  avg: number | null
  min: number | null
  max: number | null
  /** Population variance (ms^2). */
  variance: number | null
  /** Population standard deviation sqrt(variance) in ms. */
  stddev: number | null
  /** Packet loss percentage (0..100); null when `ping_count <= 0`. */
  loss: number | null
  count: number
  lost: number
  ok: number
  timestamp: number | null
  tone: LossTone
}

export function lossTone(lossPct: number | null): LossTone {
  if (lossPct === null || !Number.isFinite(lossPct)) return 'unknown'
  if (lossPct >= LOSS_DANGER_PCT) return 'danger'
  if (lossPct >= LOSS_WARN_PCT) return 'warn'
  return 'ok'
}

/** Semantic latency tier (mapped to CSS tokens in `presentation/tones.ts`). */
export function latencyTone(ms: number | null, isTimeout = false): LatencyTone {
  if (ms === null || !Number.isFinite(ms)) return isTimeout ? 'timeout' : 'unknown'
  if (ms < LATENCY_FAST_MS) return 'fast'
  if (ms < LATENCY_MEDIUM_MS) return 'medium'
  return 'slow'
}

export function normalizeProbeLimit(limit: number | null | undefined): number {
  return Math.max(1, Math.floor(limit || DEFAULT_PROBE_LIMIT))
}

export function probeStats(p: PingProbe): ProbeSummary {
  const count = Number.isFinite(p.ping_count) && p.ping_count > 0 ? p.ping_count : 0
  const lost = Number.isFinite(p.loss_count) && p.loss_count > 0 ? Math.min(count, p.loss_count) : 0
  const ok = Math.max(0, count - lost)
  const avg = ok > 0 && typeof p.latency_sum_ms === 'number' && Number.isFinite(p.latency_sum_ms)
    ? p.latency_sum_ms / ok
    : null
  const loss = count > 0 ? (lost / count) * 100 : null
  const variance = typeof p.latency_variance_ms2 === 'number' && Number.isFinite(p.latency_variance_ms2) && p.latency_variance_ms2 >= 0
    ? p.latency_variance_ms2
    : null
  const min = typeof p.min_latency_ms === 'number' && Number.isFinite(p.min_latency_ms) ? p.min_latency_ms : null
  const max = typeof p.max_latency_ms === 'number' && Number.isFinite(p.max_latency_ms) ? p.max_latency_ms : null
  const timestamp = typeof p.timestamp === 'number' && Number.isFinite(p.timestamp) ? p.timestamp : null

  return {
    target: p.target,
    avg,
    min,
    max,
    variance,
    stddev: variance !== null ? Math.sqrt(variance) : null,
    loss,
    count,
    lost,
    ok,
    timestamp,
    tone: lossTone(loss),
  }
}

/** Preserves server order; keeps probes with a non-empty target (including `ping_count === 0` so unknown state is honest). */
export function probeList(node: BlingNode): ProbeSummary[] {
  const probes = node.status?.ping_probes
  if (!Array.isArray(probes)) return []
  return probes
    .filter((p): p is PingProbe => Boolean(p && typeof p.target === 'string' && p.target.length > 0))
    .map(probeStats)
}

/** Deduplicated non-empty raw target names for history queries. */
export function probeTargets(node: BlingNode): string[] {
  const probes = node.status?.ping_probes
  if (!Array.isArray(probes)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of probes) {
    if (p && typeof p.target === 'string' && p.target.length > 0 && !seen.has(p.target)) {
      seen.add(p.target)
      out.push(p.target)
    }
  }
  return out
}

/**
 * Select probes by comma-separated `names` (English or Chinese comma, case-insensitive),
 * preserving the operator's specified order; otherwise take the first `limit`.
 */
export function pickProbes<T extends { target: string }>(probes: readonly T[], names: string, limit: number): T[] {
  const wanted = names.split(/[,，]/).map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!wanted.length) return probes.slice(0, Math.max(1, Math.floor(limit)))
  const out: T[] = []
  const seen = new Set<string>()
  for (const w of wanted) {
    for (const p of probes) {
      if (!seen.has(p.target) && p.target.trim().toLowerCase() === w) {
        seen.add(p.target)
        out.push(p)
      }
    }
  }
  return out
}

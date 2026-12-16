import type { ResolutionSeconds } from '../types/api.ts'

/** Exact server-enforced maximum spans (to_ms - from_ms) from the Bling API spec. */
export const MAX_SPAN_MS = {
  minute: 86_400_000, // 24h (resolution_s=60)
  hour: 5_184_000_000, // 60d (resolution_s=3600)
  traffic: 259_200_000, // 3d (180s buckets)
  trafficDays: 31_536_000_000, // 365d
  availability: 7_776_000_000, // 90d
} as const

export const RESOURCE_RANGES = [
  { hours: 1, label: '1H' },
  { hours: 6, label: '6H' },
  { hours: 24, label: '24H' },
  { hours: 168, label: '7D' },
  { hours: 720, label: '30D' },
  { hours: 1440, label: '60D' },
] as const

export const TRAFFIC_RANGES = [
  { hours: 1, label: '1H' },
  { hours: 6, label: '6H' },
  { hours: 24, label: '24H' },
  { hours: 72, label: '3D' },
] as const

export const DAILY_TRAFFIC_RANGES = [
  { hours: 168, label: '7D' },
  { hours: 720, label: '30D' },
  { hours: 2160, label: '90D' },
  { hours: 8760, label: '1Y' },
] as const

export const AVAILABILITY_RANGES = [
  { days: 14, label: '14D' },
  { days: 30, label: '30D' },
  { days: 60, label: '60D' },
  { days: 90, label: '90D' },
] as const

export function resolutionForSpan(spanMs: number): ResolutionSeconds {
  return spanMs <= MAX_SPAN_MS.minute ? 60 : 3600
}

export function makeRange(spanMs: number, maxSpanMs: number, nowMs = Date.now()): { from_ms: number, to_ms: number } {
  const to = Math.max(1, Math.floor(nowMs))
  const clamped = Math.max(1, Math.min(Math.floor(spanMs), maxSpanMs))
  return { from_ms: Math.max(0, to - clamped), to_ms: to }
}

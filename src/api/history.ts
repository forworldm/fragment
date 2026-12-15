import { BlingApiError, buildHistoryUrl, fetchBlingJson } from './client.ts'
import { normalizedApiBase } from './config.ts'
import { createQueue } from './queue.ts'
import type {
  AvailabilityData,
  DailyTrafficData,
  HistoryEnvelope,
  LoadHistoryData,
  ProbeHistoryData,
  ResolutionSeconds,
  ResourceHistoryData,
  TrafficHistoryData,
} from './types.ts'

export const HISTORY_CONCURRENCY = 4
export const HOUR_MS = 3_600_000
export const DAY_MS = 86_400_000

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

const enqueue = createQueue(HISTORY_CONCURRENCY)

export function resolutionForSpan(spanMs: number): ResolutionSeconds {
  return spanMs <= MAX_SPAN_MS.minute ? 60 : 3600
}

export function makeRange(spanMs: number, maxSpanMs: number, nowMs = Date.now()): { from_ms: number, to_ms: number } {
  const to = Math.max(1, Math.floor(nowMs))
  const clamped = Math.max(1, Math.min(Math.floor(spanMs), maxSpanMs))
  return { from_ms: Math.max(0, to - clamped), to_ms: to }
}

function validateEnvelope<T extends { points: unknown[] }>(body: unknown): HistoryEnvelope<T> {
  const env = body as Partial<HistoryEnvelope<T>> | null
  if (
    !env || typeof env !== 'object'
    || !env.data || !Array.isArray(env.data.points)
    || !env.meta || !Number.isFinite(env.meta.from_ms) || !Number.isFinite(env.meta.to_ms)
  ) {
    throw new BlingApiError(200, 'bad_payload', '历史接口响应结构无效')
  }
  return env as HistoryEnvelope<T>
}

function requestHistory<T extends { points: unknown[] }>(
  nodeId: string,
  segments: readonly string[],
  query: Record<string, number>,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<T>> {
  const url = buildHistoryUrl(normalizedApiBase(), nodeId, segments, query)
  return enqueue(async () => {
    const raw = await fetchBlingJson<unknown>(url, { signal })
    signal?.throwIfAborted()
    return validateEnvelope<T>(raw)
  }, signal)
}

export function fetchResourceHistory(
  nodeId: string,
  fromMs: number,
  toMs: number,
  resolutionS: ResolutionSeconds,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<ResourceHistoryData>> {
  return requestHistory<ResourceHistoryData>(
    nodeId,
    ['resources'],
    { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs), resolution_s: resolutionS },
    signal,
  )
}

export function fetchLoadHistory(
  nodeId: string,
  fromMs: number,
  toMs: number,
  resolutionS: ResolutionSeconds,
  windowMs: number,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<LoadHistoryData>> {
  return requestHistory<LoadHistoryData>(
    nodeId,
    ['load'],
    {
      from_ms: Math.floor(fromMs),
      to_ms: Math.floor(toMs),
      resolution_s: resolutionS,
      window_ms: Math.floor(windowMs),
    },
    signal,
  )
}

export function fetchProbeHistory(
  nodeId: string,
  targetName: string,
  fromMs: number,
  toMs: number,
  resolutionS: ResolutionSeconds,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<ProbeHistoryData>> {
  if (!targetName) {
    return Promise.reject(new BlingApiError(400, 'invalid_target', '探测目标名称不能为空', 'target_name'))
  }
  return requestHistory<ProbeHistoryData>(
    nodeId,
    ['probes', targetName],
    { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs), resolution_s: resolutionS },
    signal,
  )
}

/** Fixed 180s buckets; does NOT accept `resolution_s`. Max span: 3 days. */
export function fetchTrafficHistory(
  nodeId: string,
  fromMs: number,
  toMs: number,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<TrafficHistoryData>> {
  return requestHistory<TrafficHistoryData>(
    nodeId,
    ['traffic'],
    { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs) },
    signal,
  )
}

/** Daily summary by node calendar day; does NOT accept `resolution_s`. Max span: 365 days. */
export function fetchDailyTrafficHistory(
  nodeId: string,
  fromMs: number,
  toMs: number,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<DailyTrafficData>> {
  return requestHistory<DailyTrafficData>(
    nodeId,
    ['traffic', 'days'],
    { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs) },
    signal,
  )
}

/** Completed UTC calendar days; does NOT accept `resolution_s`. Max span: 90 days. */
export function fetchAvailabilityHistory(
  nodeId: string,
  fromMs: number,
  toMs: number,
  signal?: AbortSignal,
): Promise<HistoryEnvelope<AvailabilityData>> {
  return requestHistory<AvailabilityData>(
    nodeId,
    ['availability'],
    { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs) },
    signal,
  )
}

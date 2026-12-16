import { HISTORY_CONCURRENCY } from '../config/constants.ts'
import type {
  AvailabilityData,
  DailyTrafficData,
  HistoryEnvelope,
  LoadHistoryData,
  ProbeHistoryData,
  ResolutionSeconds,
  ResourceHistoryData,
  TrafficHistoryData,
} from '../types/api.ts'
import { BlingApiError } from './errors.ts'
import { buildHistoryUrl, fetchBlingJson } from './http.ts'
import { createQueue, type TaskQueue } from './queue.ts'

/** Shared default queue so sparklines and detail panels share the concurrency cap of 4. */
const defaultHistoryQueue = createQueue(HISTORY_CONCURRENCY)

export function validateHistoryEnvelope<T extends { points: unknown[] }>(body: unknown): HistoryEnvelope<T> {
  const env = body as Partial<HistoryEnvelope<T>> | null
  if (
    !env || typeof env !== 'object'
    || !env.data || !Array.isArray(env.data.points)
    || !env.meta || !Number.isFinite(env.meta.from_ms) || !Number.isFinite(env.meta.to_ms)
  ) {
    throw new BlingApiError(200, 'bad_payload')
  }
  return env as HistoryEnvelope<T>
}

export interface HistoryClientOptions {
  queue?: TaskQueue
  fetchImpl?: typeof fetch
}

export interface HistoryClient {
  resources(nodeId: string, fromMs: number, toMs: number, resolutionS: ResolutionSeconds, signal?: AbortSignal): Promise<HistoryEnvelope<ResourceHistoryData>>
  load(nodeId: string, fromMs: number, toMs: number, resolutionS: ResolutionSeconds, windowMs: number, signal?: AbortSignal): Promise<HistoryEnvelope<LoadHistoryData>>
  probe(nodeId: string, targetName: string, fromMs: number, toMs: number, resolutionS: ResolutionSeconds, signal?: AbortSignal): Promise<HistoryEnvelope<ProbeHistoryData>>
  /** Fixed 180s buckets; does NOT accept `resolution_s`. Max span: 3 days. */
  traffic(nodeId: string, fromMs: number, toMs: number, signal?: AbortSignal): Promise<HistoryEnvelope<TrafficHistoryData>>
  /** Daily summary by node calendar day; does NOT accept `resolution_s`. Max span: 365 days. */
  dailyTraffic(nodeId: string, fromMs: number, toMs: number, signal?: AbortSignal): Promise<HistoryEnvelope<DailyTrafficData>>
  /** Completed UTC calendar days; does NOT accept `resolution_s`. Max span: 90 days. */
  availability(nodeId: string, fromMs: number, toMs: number, signal?: AbortSignal): Promise<HistoryEnvelope<AvailabilityData>>
}

/**
 * Create a Bling history API client decoupled from any global config store.
 * `getApiBase` returns the normalized base path (e.g. `/api/v1/nodes`).
 */
export function createHistoryClient(
  getApiBase: () => string,
  options: HistoryClientOptions = {},
): HistoryClient {
  const enqueue = options.queue ?? defaultHistoryQueue
  const getFetch = () => options.fetchImpl ?? fetch

  function request<T extends { points: unknown[] }>(
    nodeId: string,
    segments: readonly string[],
    query: Record<string, number>,
    signal?: AbortSignal,
  ): Promise<HistoryEnvelope<T>> {
    const url = buildHistoryUrl(getApiBase(), nodeId, segments, query)
    return enqueue(async () => {
      const raw = await fetchBlingJson<unknown>(url, { signal }, getFetch())
      signal?.throwIfAborted()
      return validateHistoryEnvelope<T>(raw)
    }, signal)
  }

  return {
    resources(nodeId, fromMs, toMs, resolutionS, signal) {
      return request<ResourceHistoryData>(
        nodeId,
        ['resources'],
        { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs), resolution_s: resolutionS },
        signal,
      )
    },
    load(nodeId, fromMs, toMs, resolutionS, windowMs, signal) {
      return request<LoadHistoryData>(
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
    },
    probe(nodeId, targetName, fromMs, toMs, resolutionS, signal) {
      if (!targetName) {
        return Promise.reject(new BlingApiError(400, 'invalid_target', { parameter: 'target_name' }))
      }
      return request<ProbeHistoryData>(
        nodeId,
        ['probes', targetName],
        { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs), resolution_s: resolutionS },
        signal,
      )
    },
    traffic(nodeId, fromMs, toMs, signal) {
      return request<TrafficHistoryData>(
        nodeId,
        ['traffic'],
        { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs) },
        signal,
      )
    },
    dailyTraffic(nodeId, fromMs, toMs, signal) {
      return request<DailyTrafficData>(
        nodeId,
        ['traffic', 'days'],
        { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs) },
        signal,
      )
    },
    availability(nodeId, fromMs, toMs, signal) {
      return request<AvailabilityData>(
        nodeId,
        ['availability'],
        { from_ms: Math.floor(fromMs), to_ms: Math.floor(toMs) },
        signal,
      )
    },
  }
}

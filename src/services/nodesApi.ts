import type { BlingNode, DiscoveryResponse, StatsSnapshot } from '../types/api.ts'
import { BlingApiError } from './errors.ts'
import { buildNodeStatsUrl, fetchBlingJson } from './http.ts'

export function validateSnapshot(value: unknown): StatsSnapshot {
  const s = value as Partial<StatsSnapshot> | null
  if (
    !s || typeof s !== 'object'
    || typeof s.updated !== 'number' || !Number.isFinite(s.updated)
    || !Array.isArray(s.servers)
    || !s.servers.every(n => n && typeof n === 'object' && typeof n.id === 'string' && n.id.length > 0)
  ) {
    throw new BlingApiError(200, 'bad_snapshot')
  }
  return s as StatsSnapshot
}

export function validateDiscovery(value: unknown): DiscoveryResponse {
  const d = value as Partial<DiscoveryResponse> | null
  if (
    !d || typeof d !== 'object'
    || typeof d.updated !== 'number' || !Number.isFinite(d.updated)
    || !Array.isArray(d.nodes)
    || !d.nodes.every(n => n && typeof n.id === 'string' && n.id.length > 0 && typeof n.online === 'boolean')
  ) {
    throw new BlingApiError(200, 'bad_discovery')
  }
  return d as DiscoveryResponse
}

export async function fetchFullSnapshot(
  apiBase: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<StatsSnapshot> {
  const raw = await fetchBlingJson<unknown>(`${apiBase}/stats`, { cache: 'no-store', signal }, fetchImpl)
  return validateSnapshot(raw)
}

export async function fetchNodeSnapshot(
  apiBase: string,
  nodeId: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<{ snapshot: StatsSnapshot, node: BlingNode }> {
  const url = buildNodeStatsUrl(apiBase, nodeId)
  const raw = await fetchBlingJson<unknown>(url, { cache: 'no-store', signal }, fetchImpl)
  const snapshot = validateSnapshot(raw)
  const node = snapshot.servers.find(s => s.id === nodeId) ?? snapshot.servers[0]
  if (!node) throw new BlingApiError(404, 'not_found')
  return { snapshot, node }
}

export async function fetchDiscovery(
  apiBase: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoveryResponse> {
  const raw = await fetchBlingJson<unknown>(apiBase, { cache: 'no-store', signal }, fetchImpl)
  return validateDiscovery(raw)
}

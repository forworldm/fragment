import { HOUR, type History, type Kind, type RequestKey, type Issue, type Snapshot } from '../contract/bling'
import { defaults, type Settings } from '../contract/site'

export const base = '/api/v1/'
export const root = base + 'nodes'
const denied = new Set<() => void>()
/** Protected HTTP requests report refusal; identity policy belongs to the visit coordinator. */
export function onRequestDenied(listener: () => void) {
  denied.add(listener)
  return () => {
    denied.delete(listener)
  }
}
function positions(raw: unknown) {
  if (typeof raw !== 'string') return raw || {}
  if (raw.trim().startsWith('{')) {
    try {
      return JSON.parse(raw)
    } catch {
      return {}
    }
  }
  const entries = new Map<string, number[]>()
  for (const pair of raw.split(';')) {
    const div = pair.lastIndexOf(':')
    if (div < 1) continue
    const ll = pair
      .slice(div + 1)
      .split(',')
      .map(Number)
    if (ll.length === 2 && ll.every(Number.isFinite)) entries.set(pair.slice(0, div).trim(), ll)
  }
  return Object.fromEntries(entries)
}
export class RequestError extends Error implements Issue {
  constructor(
    public status: number,
    public code: string,
    public parameter?: string,
  ) {
    super(code)
  }
}
async function json(path: string, signal: AbortSignal, protectedRequest = false) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  const response = await fetch(path, {
    cache: 'no-store',
    signal: requestSignal,
  })
  if (protectedRequest && response.status === 401 && !requestSignal.aborted)
    denied.forEach((listener) => {
      try {
        listener()
      } catch (err) {
        console.error(err)
      }
    })
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (!response.ok) {
    const problem = type === 'application/problem+json' ? await response.json().catch(() => null) : null
    throw new RequestError(response.status, problem?.code || 'http', problem?.parameter)
  }
  if (type !== 'application/json') throw new RequestError(response.status, 'content')
  return response.json()
}
export async function settings(signal: AbortSignal): Promise<Settings> {
  try {
    const v = await json('./config.json', AbortSignal.any([signal, AbortSignal.timeout(1800)]))
    const result = { ...defaults, ...v }
    if (!Array.isArray(result.echo_preset_targets)) result.echo_preset_targets = []
    for (const k of ['target_coords', 'node_coords']) result[k] = positions(result[k])
    return result
  } catch {
    return defaults
  }
}
export function snapshot(payload: unknown): Snapshot {
  const raw = payload as Snapshot
  const ids = new Set<string>()
  if (!Number.isInteger(raw?.updated) || !Array.isArray(raw?.servers)) throw new RequestError(0, 'snapshot')
  for (const n of raw.servers) {
    const s = n?.status
    if (
      typeof n?.id !== 'string' ||
      !n.id ||
      ids.has(n.id) ||
      !s?.network?.ip_probe ||
      !s.network.traffic ||
      !s.network.snapshots ||
      !s.resources ||
      !s.connections ||
      !n.host ||
      !n.service_plan ||
      !Array.isArray(s.ping_probes) ||
      !Array.isArray(n.metadata?.tags)
    )
      throw new RequestError(0, 'snapshot')
    ids.add(n.id)
  }
  return raw
}
export const poll = async (signal: AbortSignal) => snapshot(await json(root + '/stats', signal, true))
export function historyUrl(q: RequestKey, end: number) {
  const { id, kind, hours, window, target } = q
  const max = kind === 'traffic' ? 72 : kind === 'traffic/days' ? 8760 : kind === 'availability' ? 2160 : 1440
  if (!id || !(hours > 0 && hours <= max) || end <= 0) throw new RequestError(400, 'invalid_range')
  const to = Math.floor(end)
  const params = new URLSearchParams({
    from_ms: String(Math.max(0, to - Math.floor(hours * HOUR))),
    to_ms: String(to),
  })
  let path = `${root}/${encodeURIComponent(id)}/history/${kind}`
  if (kind === 'resources' || kind === 'probes' || kind === 'load')
    params.set('resolution_s', hours <= 24 ? '60' : '3600')
  if (kind === 'load') {
    if (!window || !Number.isInteger(window) || window < 1) throw new RequestError(400, 'invalid_window')
    params.set('window_ms', String(window))
  }
  if (kind === 'probes') {
    if (!target) throw new RequestError(400, 'invalid_target')
    path += '/' + encodeURIComponent(target)
  }
  return path + '?' + params
}
export async function history<K extends Kind>(
  q: RequestKey<K>,
  end: number,
  signal: AbortSignal,
): Promise<History<K>> {
  const body = (await json(historyUrl(q, end), signal, true)) as History<K>
  const data = body?.data,
    meta = body?.meta
  if (
    data?.node_key !== q.id ||
    !Array.isArray(data.points) ||
    !Number.isFinite(meta?.from_ms) ||
    !(meta.to_ms >= meta.from_ms) ||
    (q.kind === 'load' && data.window_ms !== q.window) ||
    (q.kind === 'probes' && data.target_name !== q.target) ||
    (q.kind !== 'availability' && q.kind !== 'traffic/days' && !(Number(data.interval_seconds) > 0))
  )
    throw new RequestError(0, 'history')
  return body
}

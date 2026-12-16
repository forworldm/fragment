import type { BlingNode } from '../types/api.ts'

export type StackKind = 'dual' | 'v4' | 'v6' | 'unknown' | 'off'
export type OfflineReason = 'both_unreachable' | 'unprobed'

export interface OnlineState {
  online: boolean
  v4: boolean | null
  v6: boolean | null
  stack: StackKind
  offlineReason?: OfflineReason
}

export interface NodeLocation {
  /** Text shown for the node's location. */
  text: string
  /** True when taken from `metadata.region`; false when inferred from IP probe. */
  configured: boolean
  source: 'metadata' | 'ipv4' | 'ipv6'
}

export interface NodeTagItem {
  key: string
  text: string
  custom: boolean
}

/** Display name falls back to `id` when `metadata.name` is null or blank. */
export function displayName(node: Pick<BlingNode, 'id' | 'metadata'>): string {
  const name = node.metadata?.name?.trim()
  return name || node.id
}

/**
 * Derive online state & reachable IP protocol stack.
 * Snapshots have no standalone `online` boolean: when Bling marks a node offline
 * it sets both `ip_probe.ipv4.online` and `ip_probe.ipv6.online` to `false`.
 * If `GET /api/v1/nodes` discovery provides an explicit `online` flag, it breaks
 * the tie when both protocol probes are still `null` (not yet probed).
 */
export function onlineState(node: BlingNode, discoveryOnline?: boolean): OnlineState {
  const probe = node.status?.network?.ip_probe
  const v4 = typeof probe?.ipv4?.online === 'boolean' ? probe.ipv4.online : null
  const v6 = typeof probe?.ipv6?.online === 'boolean' ? probe.ipv6.online : null

  if (v4 === true || v6 === true) {
    const stack: StackKind = v4 === true && v6 === true ? 'dual' : v4 === true ? 'v4' : 'v6'
    return { online: true, v4, v6, stack }
  }

  if (v4 === false && v6 === false) {
    return { online: false, v4, v6, stack: 'off', offlineReason: 'both_unreachable' }
  }

  // At least one probe is null and neither is true.
  if (discoveryOnline === true) {
    return { online: true, v4, v6, stack: 'unknown' }
  }
  return { online: false, v4, v6, stack: 'off', offlineReason: 'unprobed' }
}

/**
 * Prefer operator-configured `metadata.region`. Fall back to IP-probe
 * `reported_region` only for display, clearly marked as probe-reported so the
 * two distinct Bling semantics are never conflated.
 */
export function locationOf(node: BlingNode): NodeLocation | null {
  const configured = node.metadata?.region?.trim()
  if (configured) {
    return { text: configured, configured: true, source: 'metadata' }
  }
  const probe = node.status?.network?.ip_probe
  const v4 = probe?.ipv4?.reported_region?.trim()
  if (v4) return { text: v4, configured: false, source: 'ipv4' }
  const v6 = probe?.ipv6?.reported_region?.trim()
  if (v6) return { text: v6, configured: false, source: 'ipv6' }
  return null
}

/** Prefer server snapshot timestamp when positive, otherwise current wall clock. */
export function referenceNow(snapshotUpdated: number, fallbackNow = Date.now()): number {
  return snapshotUpdated > 0 ? snapshotUpdated : fallbackNow
}

/** Use `client_timestamp` when pairing with `boot_time` so both share the node's clock. */
export function uptimeMs(node: BlingNode, snapshotUpdated?: number): number | null {
  const boot = node.host?.platform?.boot_time
  if (boot == null || !Number.isFinite(boot)) return null
  const ref = (Number.isFinite(node.client_timestamp) && node.client_timestamp > 0)
    ? node.client_timestamp
    : (snapshotUpdated && snapshotUpdated > 0 ? snapshotUpdated : Date.now())
  const diff = ref - boot
  return diff >= 0 ? diff : null
}

/** Elapsed ms since `client_timestamp` relative to `nowMs`, or null when missing. */
export function lastReportDiffMs(node: Pick<BlingNode, 'client_timestamp'>, nowMs: number): number | null {
  return Number.isFinite(node.client_timestamp) && node.client_timestamp > 0
    ? nowMs - node.client_timestamp
    : null
}

/** Deduplicated, trimmed metadata tags plus optional `metadata.custom` item. */
export function nodeTags(node: Pick<BlingNode, 'metadata'>, includeCustom = true): NodeTagItem[] {
  const out: NodeTagItem[] = []
  const seen = new Set<string>()
  for (const raw of node.metadata?.tags ?? []) {
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push({ key: `t:${text}`, text, custom: false })
  }
  const custom = includeCustom ? node.metadata?.custom?.trim() : ''
  if (custom) {
    out.push({ key: `c:${custom}`, text: custom, custom: true })
  }
  return out
}

/** Returns display names shared by 2+ nodes so the UI can disambiguate with `id`. */
export function duplicateDisplayNames(nodes: readonly BlingNode[]): Set<string> {
  const counts = new Map<string, number>()
  for (const n of nodes) {
    const name = displayName(n)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const dups = new Set<string>()
  for (const [name, count] of counts) {
    if (count > 1) dups.add(name)
  }
  return dups
}

/** Matches search query against id, name, region, reported regions, provider, custom, os, and tags. */
export function matchesQuery(node: BlingNode, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const probe = node.status?.network?.ip_probe
  const fields: (string | null | undefined)[] = [
    node.id,
    node.metadata?.name,
    node.metadata?.region,
    node.metadata?.provider,
    node.metadata?.custom,
    node.host?.platform?.os,
    node.host?.platform?.virtualization,
    probe?.ipv4?.reported_region,
    probe?.ipv6?.reported_region,
    ...(Array.isArray(node.metadata?.tags) ? node.metadata.tags : []),
  ]
  return fields.some(v => typeof v === 'string' && v.toLowerCase().includes(q))
}

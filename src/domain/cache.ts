import type { BlingNode, DiscoveryResponse } from '../types/api.ts'

/**
 * Full snapshot: deduplicate by `id` (preserving server display order) and
 * remove any node no longer present in the snapshot.
 */
export function applyFullSnapshot(servers: readonly BlingNode[]): BlingNode[] {
  const byId = new Map<string, BlingNode>()
  for (const s of servers) {
    if (typeof s.id === 'string' && s.id.length > 0) byId.set(s.id, s)
  }
  return [...byId.values()]
}

/**
 * Single-node snapshot or node-scoped WebSocket push:
 * ONLY updates (or appends) the included node(s); NEVER evicts other cached nodes.
 */
export function applyPartialSnapshot(current: readonly BlingNode[] | null, incoming: readonly BlingNode[]): BlingNode[] {
  const byId = new Map<string, BlingNode>()
  if (current) {
    for (const s of current) byId.set(s.id, s)
  }
  for (const s of incoming) {
    if (typeof s.id === 'string' && s.id.length > 0) byId.set(s.id, s)
  }
  return [...byId.values()]
}

/**
 * Discovery list reconciliation: removes nodes absent from `discovery.nodes`
 * and reorders retained cached nodes to match discovery order.
 */
export function reconcileWithDiscovery(
  current: readonly BlingNode[] | null,
  discovery: DiscoveryResponse,
): BlingNode[] | null {
  if (!current) return null
  const byId = new Map(current.map(n => [n.id, n]))
  const next: BlingNode[] = []
  for (const item of discovery.nodes) {
    const existing = byId.get(item.id)
    if (existing) next.push(existing)
  }
  return next
}

import type { BlingNode } from '../api/types.ts'
import { displayName, onlineState, uptimeMs } from '../domain/node.ts'
import { cpuOf, netRate, usageOf } from '../domain/resources.ts'
import { cycleUsage } from '../domain/traffic.ts'
import type { ProbeSummary } from '../domain/probes.ts'

export type SortKey = 'name' | 'cpu' | 'ram' | 'disk' | 'network' | 'ping' | 'traffic' | 'uptime'
export type SortDirection = 'ascending' | 'descending'

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

function sortValue(
  node: BlingNode,
  key: SortKey,
  discovery: ReadonlyMap<string, boolean>,
  updated: number,
  probes?: ReadonlyMap<string, ProbeSummary[]>,
): string | number | null {
  if (key === 'name') return displayName(node)
  if (key === 'traffic') {
    const c = cycleUsage(node)
    return c.used ?? (c.rx !== null || c.tx !== null ? (c.rx ?? 0) + (c.tx ?? 0) : null)
  }
  const state = onlineState(node, discovery.get(node.id))
  if (!state.online) return null
  switch (key) {
    case 'cpu': return cpuOf(node).total
    case 'ram': return usageOf(node, 'memory').percent
    case 'disk': return usageOf(node, 'disk').percent
    case 'network': {
      const r = netRate(node)
      if (r.rx === null && r.tx === null) return null
      return (r.rx ?? 0) + (r.tx ?? 0)
    }
    case 'uptime': return uptimeMs(node, updated)
    case 'ping': {
      const vals = (probes?.get(node.id) ?? [])
        .map(p => p.avg)
        .filter((v): v is number => v !== null && Number.isFinite(v))
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
    }
  }
}

/** Sort a copy, preserving server order on ties and keeping null/offline values last. */
export function sortNodes(
  list: readonly BlingNode[],
  key: SortKey,
  direction: SortDirection,
  discovery: ReadonlyMap<string, boolean>,
  updated: number,
  probes?: ReadonlyMap<string, ProbeSummary[]>,
): BlingNode[] {
  const rows = list.map(node => ({ node, value: sortValue(node, key, discovery, updated, probes) }))
  rows.sort((a, b) => {
    if (a.value === null) return b.value === null ? 0 : 1
    if (b.value === null) return -1
    const cmp = typeof a.value === 'string' && typeof b.value === 'string'
      ? collator.compare(a.value, b.value)
      : Number(a.value) - Number(b.value)
    return direction === 'ascending' ? cmp : -cmp
  })
  return rows.map(r => r.node)
}

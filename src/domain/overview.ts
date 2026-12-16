import { SPEED_HISTORY_LIMIT } from '../config/constants.ts'
import type { BlingNode } from '../types/api.ts'
import { matchesQuery, onlineState, type OnlineState } from './node.ts'
import { netRate } from './resources.ts'
import { aggregateRxTx, calendarMonthUsage, recentUsage, totalUsage, type AggregatedRxTx } from './traffic.ts'

export type FilterAxis = 'tag' | 'region' | 'provider'
export type StatusFilter = 'all' | 'online' | 'offline'

export interface SpeedSample {
  atMs: number
  rx: number
  tx: number
}

export interface GroupBucket {
  /** `null` = all nodes, `''` = ungrouped/empty bucket, otherwise raw group value. */
  value: string | null
  count: number
}

/** Single source of truth for extracting node grouping values along an axis. */
export function groupValuesFor(node: BlingNode, axis: FilterAxis): string[] {
  if (axis === 'tag') {
    const tags = Array.isArray(node.metadata?.tags) ? node.metadata.tags.map(t => t.trim()).filter(Boolean) : []
    return [...new Set(tags)]
  }
  if (axis === 'region') {
    const r = node.metadata?.region?.trim()
    return r ? [r] : []
  }
  const p = node.metadata?.provider?.trim()
  return p ? [p] : []
}

export function buildScopeKey(axis: FilterAxis, selected: string | null): string {
  return selected === null ? '*' : `${axis}:${selected}`
}

/** All rolling-throughput scope keys that a node contributes to. */
export function scopeKeysForNode(node: BlingNode): string[] {
  const keys = ['*']
  const tags = groupValuesFor(node, 'tag')
  if (tags.length) {
    for (const t of tags) keys.push(`tag:${t}`)
  }
  else {
    keys.push('tag:')
  }
  const region = groupValuesFor(node, 'region')[0] ?? ''
  keys.push(`region:${region}`)
  const provider = groupValuesFor(node, 'provider')[0] ?? ''
  keys.push(`provider:${provider}`)
  return keys
}

export function buildGroupBuckets(nodes: readonly BlingNode[], axis: FilterAxis): GroupBucket[] {
  const counts = new Map<string, number>()
  let empty = 0
  for (const n of nodes) {
    const vals = groupValuesFor(n, axis)
    if (!vals.length) { empty++; continue }
    for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  if (!counts.size) return []
  return [
    { value: null, count: nodes.length },
    ...[...counts.entries()].map(([value, count]) => ({ value, count })),
    ...(empty > 0 ? [{ value: '', count: empty }] : []),
  ]
}

export function filterByScope(nodes: readonly BlingNode[], axis: FilterAxis, selected: string | null): BlingNode[] {
  if (selected === null) return [...nodes]
  return nodes.filter((n) => {
    const vals = groupValuesFor(n, axis)
    return selected === '' ? vals.length === 0 : vals.includes(selected)
  })
}

/** Filter by search query + online status; offline nodes sink while keeping server order in each half. */
export function filterAndOrderNodes(
  nodes: readonly BlingNode[],
  discovery: ReadonlyMap<string, boolean>,
  query: string,
  statusFilter: StatusFilter,
): BlingNode[] {
  const isOn = (n: BlingNode) => onlineState(n, discovery.get(n.id)).online
  const list = nodes.filter((n) => {
    if (!matchesQuery(n, query)) return false
    if (statusFilter === 'all') return true
    return isOn(n) === (statusFilter === 'online')
  })
  return [...list].sort((a, b) => Number(isOn(b)) - Number(isOn(a)))
}

export interface NodeWithState {
  node: BlingNode
  state: OnlineState
}

export interface OverviewSummary {
  states: NodeWithState[]
  onlineCount: number
  stacks: { dual: number, v4: number, v6: number }
  speed: AggregatedRxTx
  month: AggregatedRxTx
  recent: AggregatedRxTx
  total: AggregatedRxTx
  monthPartial: boolean
}

export function summarizeOverview(
  nodes: readonly BlingNode[],
  discovery: ReadonlyMap<string, boolean>,
): OverviewSummary {
  const states = nodes.map(node => ({ node, state: onlineState(node, discovery.get(node.id)) }))
  let onlineCount = 0
  let dual = 0
  let v4 = 0
  let v6 = 0
  const onlineRates = []
  for (const { node, state } of states) {
    if (state.online) {
      onlineCount++
      onlineRates.push(netRate(node))
    }
    if (state.stack === 'dual') dual++
    else if (state.stack === 'v4') v4++
    else if (state.stack === 'v6') v6++
  }
  const month = aggregateRxTx(nodes.map(calendarMonthUsage))
  return {
    states,
    onlineCount,
    stacks: { dual, v4, v6 },
    speed: aggregateRxTx(onlineRates),
    month,
    recent: aggregateRxTx(nodes.map(recentUsage)),
    total: aggregateRxTx(nodes.map(totalUsage)),
    monthPartial: month.totalNodes > 0 && (month.rxKnown < month.totalNodes || month.txKnown < month.totalNodes),
  }
}

/** Append one full-snapshot throughput sample across every active filter scope. */
export function appendSpeedSample(
  previous: ReadonlyMap<string, SpeedSample[]>,
  list: readonly BlingNode[],
  discovery: ReadonlyMap<string, boolean>,
  atMs: number,
  limit = SPEED_HISTORY_LIMIT,
): Map<string, SpeedSample[]> {
  const totals = new Map<string, { rx: number, tx: number }>()
  totals.set('*', { rx: 0, tx: 0 })
  for (const n of list) {
    const isOn = onlineState(n, discovery.get(n.id)).online
    const r = isOn ? netRate(n) : { rx: 0, tx: 0 }
    for (const key of scopeKeysForNode(n)) {
      const acc = totals.get(key) ?? { rx: 0, tx: 0 }
      if (isOn) {
        acc.rx += r.rx ?? 0
        acc.tx += r.tx ?? 0
      }
      totals.set(key, acc)
    }
  }
  const next = new Map<string, SpeedSample[]>()
  for (const [key, total] of totals) {
    const prev = previous.get(key) ?? []
    next.set(key, [...prev, { atMs, rx: total.rx, tx: total.tx }].slice(-limit))
  }
  return next
}

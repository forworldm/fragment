import { type Probe, type Reading, type Server } from '../contract/bling'
import type { Limits } from '../contract/site'
import { both, invoice } from './billing'

export const nameOf = (n: Server) => (n.metadata.name?.trim() ? n.metadata.name : n.id)
export function groupOf(n: Server) {
  const key = n.metadata.tags.find((t) => /^group:.+/.test(t))
  return key?.slice(6).trim() || n.metadata.region?.trim() || ''
}
export function matches(n: Server, term: string) {
  const { metadata: m, host: h } = n
  return [n.id, m.name, m.custom, m.provider, m.region, h.platform.os, h.cpu.model, ...m.tags].some((v) =>
    v?.toLowerCase().includes(term.toLowerCase().trim()),
  )
}
export function reach(n: Server) {
  const { ipv4, ipv6 } = n.status.network.ip_probe
  if (ipv4.online || ipv6.online) return true
  return ipv4.online === false && ipv6.online === false ? false : null
}
export function stack(n: Server) {
  const { ipv4, ipv6 } = n.status.network.ip_probe
  if (ipv4.online) return ipv6.online ? 'V4+V6' : 'IPv4'
  return ipv6.online ? 'IPv6' : reach(n) === false ? 'OFF' : '?'
}
export function uptime(n: Server) {
  const boot = n.host.platform.boot_time
  return boot == null || boot > n.client_timestamp ? null : (n.client_timestamp - boot) / 1000
}
export function percent(n: Server, key: 'memory' | 'disk' | 'swap') {
  const used = n.status.resources[key].used_bytes,
    size = n.host[key].total_bytes
  return used != null && size != null && size > 0 ? (used / size) * 100 : null
}
export function stats(p: Probe) {
  const ok = p.ping_count - p.loss_count
  return {
    success: ok,
    latency: ok > 0 && p.latency_sum_ms != null ? p.latency_sum_ms / ok : null,
    loss: p.ping_count > 0 ? (100 * p.loss_count) / p.ping_count : null,
    deviation: p.latency_variance_ms2 != null ? Math.sqrt(p.latency_variance_ms2) : null,
  }
}
export const probes = (n: Server, more = false) =>
  n.status.ping_probes.filter((p) => !!p.target).slice(0, more ? undefined : 3)
export const loads = (n: Server) => [
  ...new Set(n.status.resources.load.map((w) => w.period_ms).filter((x) => Number.isInteger(x) && x > 0)),
]
export const causes = ['offline', 'cpu', 'ram', 'disk', 'expiry'] as const
export function concern(n: Server, limit: Limits, at = Date.now()) {
  const causesForNode = [
    reach(n) === false ? 1 : null,
    n.status.resources.cpu.total_pct,
    percent(n, 'memory'),
    percent(n, 'disk'),
    invoice(n, at).left,
  ]
  const tests = [1, limit.cpu, limit.ram, limit.disk, 15]
  for (const [index, value] of causesForNode.entries()) {
    if (value != null && (index === 4 ? value <= tests[index] : value >= tests[index]))
      return { node: n, kind: causes[index], rank: index, value }
  }
  return null
}
export type Concern = NonNullable<ReturnType<typeof concern>>
export function watch(nodes: Server[], limit: Limits, at = Date.now()) {
  return nodes
    .map((n) => concern(n, limit, at))
    .filter((v): v is Concern => !!v)
    .sort((a, b) => a.rank - b.rank)
}
export function compare(a: Reading, b: Reading, asc = false) {
  return a == null ? (b == null ? 0 : 1) : b == null ? -1 : asc ? a - b : b - a
}
const orders: Record<string, (n: Server) => Reading> = {
  cpu: (n) => n.status.resources.cpu.total_pct,
  ram: (n) => percent(n, 'memory'),
  disk: (n) => percent(n, 'disk'),
  load: (n) => n.status.resources.load[0]?.value ?? null,
  speed: (n) => both(n.status.network.traffic.rate),
  traffic: (n) => both(n.status.network.traffic.total),
  expiry: (n) => invoice(n).term?.end ?? null,
}
export function sortBy(nodes: Server[], by: string) {
  if (by === 'name')
    return [...nodes].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'zh', { numeric: true }))
  if (!Object.hasOwn(orders, by)) return nodes
  return [...nodes].sort((a, b) => compare(orders[by](a), orders[by](b), by === 'expiry'))
}
export function total(items: Reading[]): Reading {
  if (!items.length || items.some((x) => x == null)) return null
  return items.reduce<number>((acc, x) => acc + x!, 0)
}
export function overview(nodes: Server[]) {
  const on = nodes.filter((n) => reach(n) === true),
    off = nodes.filter((n) => reach(n) === false)
  const add = (key: 'total' | 'rate', dir: 'rx' | 'tx') =>
    total((key === 'rate' ? on : nodes).map((n) => n.status.network.traffic[key][dir]))
  return {
    on: on.length,
    off: off.length,
    count: nodes.length,
    awake: nodes.length > 0 && nodes.length === on.length,
    rate: { rx: add('rate', 'rx'), tx: add('rate', 'tx') },
    total: { rx: add('total', 'rx'), tx: add('total', 'tx') },
  }
}

import type { BlingNode, ConnectionCounts } from '../types/api.ts'

function finite(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function nonNeg(v: number | null | undefined): number | null {
  const n = finite(v)
  return n !== null && n >= 0 ? n : null
}

export interface CpuBreakdown {
  total: number | null
  user: number | null
  system: number | null
  iowait: number | null
  steal: number | null
  cores: number | null
}

export function cpuOf(node: BlingNode): CpuBreakdown {
  const cpu = node.status?.resources?.cpu
  return {
    total: nonNeg(cpu?.total_pct),
    user: nonNeg(cpu?.user_pct),
    system: nonNeg(cpu?.system_pct),
    iowait: nonNeg(cpu?.iowait_pct),
    steal: nonNeg(cpu?.steal_pct),
    cores: nonNeg(node.host?.cpu?.logical_cores),
  }
}

export interface LoadWindow {
  periodMs: number
  value: number | null
}

/** Load entries sorted by window ascending; deduplicated by `period_ms`. */
export function loadList(node: BlingNode, limit = Infinity): LoadWindow[] {
  const loads = node.status?.resources?.load
  if (!Array.isArray(loads)) return []
  const byPeriod = new Map<number, number | null>()
  for (const entry of loads) {
    if (!entry || typeof entry.period_ms !== 'number' || !Number.isFinite(entry.period_ms) || entry.period_ms <= 0) {
      continue
    }
    byPeriod.set(Math.floor(entry.period_ms), nonNeg(entry.value))
  }
  return [...byPeriod.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, limit)
    .map(([periodMs, value]) => ({ periodMs, value }))
}

export interface ByteUsage {
  used: number | null
  total: number | null
  /** 0..100 percentage, or null when either reading is missing or total <= 0. */
  percent: number | null
}

export function usageOf(node: BlingNode, key: 'memory' | 'swap' | 'disk'): ByteUsage {
  const total = nonNeg(node.host?.[key]?.total_bytes)
  const used = nonNeg(node.status?.resources?.[key]?.used_bytes)
  const percent = used !== null && total !== null && total > 0
    ? Math.min(100, (used / total) * 100)
    : null
  return { used, total, percent }
}

export function hasSwap(swap: ByteUsage | null): boolean {
  return Boolean(swap && ((swap.total !== null && swap.total > 0) || (swap.used !== null && swap.used > 0)))
}

export function diskIo(node: BlingNode): { read: number | null, write: number | null } {
  const disk = node.status?.resources?.disk
  return {
    read: nonNeg(disk?.read_rate),
    write: nonNeg(disk?.write_rate),
  }
}

export function netRate(node: BlingNode): { rx: number | null, tx: number | null } {
  const rate = node.status?.network?.traffic?.rate
  return {
    rx: nonNeg(rate?.rx),
    tx: nonNeg(rate?.tx),
  }
}

export function tasksOf(node: BlingNode): { processes: number | null, threads: number | null } {
  const tasks = node.status?.resources?.tasks
  return {
    processes: nonNeg(tasks?.processes),
    threads: nonNeg(tasks?.threads),
  }
}

export const CONNECTION_KEYS: readonly { key: keyof ConnectionCounts, label: string }[] = [
  { key: 'tcp', label: 'TCP' },
  { key: 'udp', label: 'UDP' },
  { key: 'time_wait', label: 'TIME_WAIT' },
  { key: 'raw', label: 'RAW' },
]

/** Sum IPv4 + IPv6 for a connection state; null only when both are missing. */
export function sumConn(node: BlingNode, key: keyof ConnectionCounts): number | null {
  const conns = node.status?.connections
  const v4 = nonNeg(conns?.ipv4?.[key])
  const v6 = nonNeg(conns?.ipv6?.[key])
  if (v4 === null && v6 === null) return null
  return (v4 ?? 0) + (v6 ?? 0)
}

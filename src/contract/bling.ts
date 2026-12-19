export type Reading = number | null
export type Text = string | null
export type Period = 'monthly' | 'quarterly' | 'semi_annual' | 'annual' | 'one_time'
export interface Cycle {
  period: Period
  date: number
  offset_ms: Reading
}
export interface Payment {
  cycle: Cycle
  price: number
  currency: string
  auto_renew: boolean
}
export type Accounting = 'sum' | 'max' | 'rx' | 'tx'
export interface TrafficPlan {
  cycle: Cycle
  accounting_mode: Accounting
  limit_bytes: number
}
export interface Pair {
  rx: Reading
  tx: Reading
}
export interface RateSample {
  received: number
  report: number
  rate: Pair
}
export interface IpProbe {
  source: Text
  address: null
  reported_region: Text
  online: boolean | null
}
export interface Latencies {
  min_latency_ms: Reading
  max_latency_ms: Reading
  latency_variance_ms2: Reading
}
export interface Probe extends Latencies {
  target: string
  timestamp: Reading
  ping_count: number
  loss_count: number
  latency_sum_ms: number
}
export interface Server {
  id: string
  client_timestamp: number
  metadata: {
    name: Text
    order: Reading
    provider: Text
    region: Text
    timezone_offset_ms: Reading
    custom: Text
    tags: string[]
  }
  service_plan: { payment: Payment | null; traffic: TrafficPlan | null }
  host: {
    platform: { os: Text; kernel: Text; virtualization: Text; boot_time: Reading }
    cpu: { model: Text; logical_cores: Reading }
    memory: { total_bytes: Reading }
    swap: { total_bytes: Reading }
    disk: { total_bytes: Reading }
  }
  status: {
    resources: {
      cpu: {
        total_pct: Reading
        user_pct: Reading
        system_pct: Reading
        iowait_pct: Reading
        steal_pct: Reading
      }
      load: { period_ms: number; value: Reading }[]
      memory: { used_bytes: Reading }
      swap: { used_bytes: Reading }
      disk: { used_bytes: Reading; read_rate: Reading; write_rate: Reading }
      tasks: { processes: Reading; threads: Reading }
    }
    network: {
      ip_probe: Record<'ipv4' | 'ipv6', IpProbe>
      snapshots: {
        calendar: Record<'day' | 'month' | 'year', Pair>
        billing: Record<'daily' | 'monthly' | 'annual', Pair>
      }
      traffic: { rate: Pair; total: Pair; recent: Pair }
    }
    connections: Record<'ipv4' | 'ipv6', { tcp: Reading; udp: Reading; time_wait: Reading; raw: Reading }>
    ping_probes: Probe[]
  }
}
export interface Snapshot {
  updated: number
  servers: Server[]
}

export interface ResourcePoint {
  at_ms: number
  cpu_percent: Reading
  memory_percent: Reading
  disk_percent: Reading
  rx_bytes_per_second: Reading
  tx_bytes_per_second: Reading
  processes: Reading
  threads: Reading
  ipv4_tcp: Reading
  ipv4_udp: Reading
  ipv6_tcp: Reading
  ipv6_udp: Reading
}
export interface LoadPoint {
  at_ms: number
  load: Reading
}
export interface ProbePoint extends Latencies {
  at_ms: number
  latency_ms: Reading
  packet_loss_percent: Reading
}
export interface MiB {
  rx_mib: number
  tx_mib: number
}
export interface UsagePoint extends MiB {
  at_ms: number
}
export interface DayPoint extends MiB {
  day: string
}
export interface DayStatus {
  day: string
  online_percent: Reading
}
export interface PointByKind {
  resources: ResourcePoint
  load: LoadPoint
  probes: ProbePoint
  traffic: UsagePoint
  'traffic/days': DayPoint
  availability: DayStatus
}
export type Kind = keyof PointByKind
export interface Range {
  from_ms: number
  to_ms: number
}
export interface Meta extends Range {
  generated_at_ms: number
}
export interface History<K extends Kind> {
  data: {
    node_key: string
    interval_seconds?: number
    window_ms?: number
    target_name?: string
    points: PointByKind[K][]
  }
  meta: Meta
}
export interface RequestKey<K extends Kind = Kind> {
  id: string
  kind: K
  hours: number
  target?: string
  window?: number
}
export interface Issue {
  status: number
  code: string
  parameter?: string
}
export interface RecordState<K extends Kind> {
  busy: boolean
  value?: History<K>
  issue?: Issue
}
export type Read = <K extends Kind>(key: RequestKey<K>) => RecordState<K>
export const query = <K extends Kind>(
  id: string,
  kind: K,
  hours: number,
  extra?: string | number,
): RequestKey<K> => ({
  id,
  kind,
  hours,
  ...(typeof extra === 'string' ? { target: extra } : typeof extra === 'number' ? { window: extra } : {}),
})
export const identity = (q: RequestKey) => JSON.stringify([q.kind, q.id, q.hours, q.target, q.window])
export const HOUR = 3600000,
  DAY = 24 * HOUR
export const ranges = {
  resources: [1, 3, 6, 12, 24, 72, 168, 336, 720, 1440],
  traffic: [1, 6, 12, 24, 48, 72],
  'traffic/days': [168, 720, 2160, 4320, 8760],
  availability: [168, 336, 720, 1440, 2160],
}

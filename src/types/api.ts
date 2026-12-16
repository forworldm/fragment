/**
 * Exact TypeScript definitions for the Bling frontend API and shared protocol DTOs.
 * Timestamps are Unix epoch milliseconds unless noted otherwise.
 * L0 leaf module: zero runtime code and zero imports.
 */

export type CyclePeriod = 'monthly' | 'quarterly' | 'semi_annual' | 'annual' | 'one_time'
export type AccountingMode = 'sum' | 'max' | 'tx' | 'rx'
export type ResolutionSeconds = 60 | 3600
export type TransportState = 'connecting' | 'live' | 'polling' | 'error'

export interface PlanCycle {
  period: CyclePeriod | (string & {})
  /** MMDD, YYMMDD, or YYYYMMDD (e.g. 115 => Jan 15). */
  date: number
  /** Signed offset subtracted from UTC midnight of the cycle date. null => 0. */
  offset_ms: number | null
}

export interface PaymentPlan {
  cycle: PlanCycle
  price: number
  currency: string
  auto_renew: boolean
}

export interface TrafficPlan {
  cycle: PlanCycle
  accounting_mode: AccountingMode | (string & {})
  limit_bytes: number
}

export interface NodeMetadata {
  name: string | null
  provider: string | null
  order: number | null
  custom: string | null
  /** Configured region; distinct from IP-probe reported_region. */
  region: string | null
  timezone_offset_ms: number | null
  tags: string[]
}

export interface DiscoveryMetadata {
  name: string | null
  order: number | null
  region: string | null
  tags: string[]
}

export interface DiscoveryNode {
  id: string
  online: boolean
  metadata: DiscoveryMetadata
}

export interface DiscoveryResponse {
  updated: number
  nodes: DiscoveryNode[]
}

export interface RxTx {
  rx: number | null
  tx: number | null
}

export interface IpProbe {
  source: string | null
  /** Always null in HTTP and WebSocket snapshots. */
  address: null
  reported_region: string | null
  online: boolean | null
}

export interface LoadEntry {
  period_ms: number
  value: number | null
}

export interface ConnectionCounts {
  tcp: number | null
  udp: number | null
  time_wait: number | null
  raw: number | null
}

export interface PingProbe {
  target: string
  timestamp: number | null
  ping_count: number
  loss_count: number
  latency_sum_ms: number
  min_latency_ms: number | null
  max_latency_ms: number | null
  latency_variance_ms2: number | null
}

export interface BlingNode {
  /** Non-empty unique identifier; used as {node_key} and cache key. */
  id: string
  /** Reported from the node's own clock (may skew from server time). */
  client_timestamp: number
  metadata: NodeMetadata
  service_plan: {
    payment: PaymentPlan | null
    traffic: TrafficPlan | null
  }
  host: {
    platform: {
      os: string | null
      kernel: string | null
      virtualization: string | null
      boot_time: number | null
    }
    cpu: {
      model: string | null
      logical_cores: number | null
    }
    memory: { total_bytes: number | null }
    swap: { total_bytes: number | null }
    disk: { total_bytes: number | null }
  }
  status: {
    resources: {
      cpu: {
        total_pct: number | null
        user_pct: number | null
        system_pct: number | null
        iowait_pct: number | null
        steal_pct: number | null
      }
      load: LoadEntry[]
      memory: { used_bytes: number | null }
      swap: { used_bytes: number | null }
      disk: {
        used_bytes: number | null
        read_rate: number | null
        write_rate: number | null
      }
      tasks: {
        processes: number | null
        threads: number | null
      }
    }
    network: {
      ip_probe: {
        ipv4: IpProbe
        ipv6: IpProbe
      }
      snapshots: {
        calendar: {
          day: RxTx | null
          month: RxTx | null
          year: RxTx | null
        }
        billing: {
          daily: RxTx | null
          monthly: RxTx | null
          annual: RxTx | null
        }
      }
      traffic: {
        rate: RxTx
        total: RxTx
        /** Traffic transferred in the most recent 2 hours. */
        recent: RxTx
      }
    }
    connections: {
      ipv4: ConnectionCounts
      ipv6: ConnectionCounts
    }
    ping_probes: PingProbe[]
  }
}

export interface StatsSnapshot {
  updated: number
  servers: BlingNode[]
}

export interface HistoryMeta {
  from_ms: number
  to_ms: number
  generated_at_ms: number
}

export interface HistoryEnvelope<TData> {
  data: TData
  meta: HistoryMeta
}

export interface ResourceHistoryPoint {
  at_ms: number
  cpu_percent: number | null
  memory_percent: number | null
  disk_percent: number | null
  rx_bytes_per_second: number | null
  tx_bytes_per_second: number | null
  processes: number | null
  threads: number | null
  ipv4_tcp: number | null
  ipv4_udp: number | null
  ipv6_tcp: number | null
  ipv6_udp: number | null
}

export interface ResourceHistoryData {
  node_key: string
  interval_seconds: ResolutionSeconds
  points: ResourceHistoryPoint[]
}

export interface LoadHistoryPoint {
  at_ms: number
  load: number | null
}

export interface LoadHistoryData {
  node_key: string
  interval_seconds: ResolutionSeconds
  window_ms: number
  points: LoadHistoryPoint[]
}

export interface ProbeHistoryPoint {
  at_ms: number
  latency_ms: number | null
  min_latency_ms: number | null
  max_latency_ms: number | null
  latency_variance_ms2: number | null
  packet_loss_percent: number | null
}

export interface ProbeHistoryData {
  node_key: string
  interval_seconds: ResolutionSeconds
  target_name: string
  points: ProbeHistoryPoint[]
}

export interface TrafficHistoryPoint {
  at_ms: number
  rx_mib: number
  tx_mib: number
}

export interface TrafficHistoryData {
  node_key: string
  interval_seconds: number
  points: TrafficHistoryPoint[]
}

export interface DailyTrafficPoint {
  /** Node calendar day (YYYY-MM-DD); boundary may reflect node timezone offset. */
  day: string
  rx_mib: number
  tx_mib: number
}

export interface DailyTrafficData {
  node_key: string
  points: DailyTrafficPoint[]
}

export interface AvailabilityPoint {
  /** Completed UTC calendar day (YYYY-MM-DD). */
  day: string
  /** null means either no server observation OR zero online duration. */
  online_percent: number | null
}

export interface AvailabilityData {
  node_key: string
  points: AvailabilityPoint[]
}

export type BlingProblemCode =
  | 'invalid_encoding'
  | 'invalid_target'
  | 'invalid_range'
  | 'invalid_resolution'
  | 'invalid_window'
  | 'duplicate_parameter'
  | 'unknown_parameter'
  | 'range_too_large'
  | 'not_found'
  | 'internal_error'
  | 'storage_unavailable'

export interface BlingProblem {
  type?: string
  title?: string
  status?: number
  code?: BlingProblemCode | (string & {})
  parameter?: string
}

/** Structured error contract shared between `services/` and `presentation/` without coupling them. */
export interface ApiErrorInfo {
  readonly isBlingApiError: true
  readonly status: number
  readonly code: string
  readonly parameter?: string
  readonly title?: string
}

export type WsCommand =
  | { command: 'subscribe', args: { nodes: string[] } }
  | { command: 'unsubscribe', args: { nodes: string[] } }
  | { command: 'stop' }
  | { command: 'start' }

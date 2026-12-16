import type { PaymentStatus } from '../domain/cycle.ts'
import type { NodeLocation, OnlineState } from '../domain/node.ts'
import type { FilterAxis, GroupBucket } from '../domain/overview.ts'
import type { ProbeSummary } from '../domain/probes.ts'
import type { CycleUsage, CycleUsageKind, TrafficBreakdownKey, TrafficBreakdownRow } from '../domain/traffic.ts'
import type { AvailabilityPoint, IpProbe, ResolutionSeconds, TransportState } from '../types/api.ts'
import { formatDateTime } from '../utils/datetime.ts'
import { bytes, formatLoss, formatMs } from '../utils/format.ts'

export function onlineBadge(state: OnlineState): string {
  switch (state.stack) {
    case 'dual': return 'V4+V6'
    case 'v4': return 'IPv4'
    case 'v6': return 'IPv6'
    case 'unknown': return 'ONLINE'
    case 'off': return 'OFFLINE'
  }
}

export function onlineLabel(state: OnlineState): string {
  switch (state.stack) {
    case 'dual': return '在线 · IPv4 / IPv6 双栈'
    case 'v4': return '在线 · 仅 IPv4 可达'
    case 'v6': return '在线 · 仅 IPv6 可达'
    case 'unknown': return '在线 · IP 协议探测未知'
    case 'off':
      return state.offlineReason === 'both_unreachable'
        ? '离线（IPv4 / IPv6 均不可达）'
        : '离线或尚未收到有效 IP 探测'
  }
}

export function locationSourceLabel(loc: NodeLocation): string {
  if (loc.configured) return `配置地区：${loc.text}`
  const proto = loc.source === 'ipv4' ? 'IPv4' : 'IPv6'
  return `${proto} 探测地区（未配置节点地区）：${loc.text}`
}

export function formatIpProbe(p: IpProbe | undefined): string {
  if (!p) return '—'
  const st = p.online === true ? '在线' : p.online === false ? '不可达' : '未知'
  return [st, p.reported_region, p.source].filter(Boolean).join(' · ')
}

const PERIOD_LABELS: Record<string, string> = {
  monthly: '月付',
  quarterly: '季付',
  semi_annual: '半年付',
  annual: '年付',
  one_time: '一次性',
}

const TRAFFIC_PERIOD_LABELS: Record<string, string> = {
  monthly: '每月',
  quarterly: '每季',
  semi_annual: '每半年',
  annual: '每年',
  one_time: '一次性',
}

const MODE_LABELS: Record<string, { short: string, long: string }> = {
  sum: { short: '双向', long: '收发合计 (sum)' },
  max: { short: '较大', long: '收发取较大值 (max)' },
  tx: { short: '出向', long: '仅发送 (tx)' },
  rx: { short: '入向', long: '仅接收 (rx)' },
}

const CYCLE_KIND_LABELS: Record<CycleUsageKind, string> = {
  billing_monthly: '计费月',
  billing_annual: '计费年',
  calendar_month: '自然月',
}

const BREAKDOWN_LABELS: Record<TrafficBreakdownKey, string> = {
  recent: '近 2 小时',
  cal_day: '自然日',
  cal_month: '自然月',
  cal_year: '自然年',
  bill_daily: '计费日',
  bill_monthly: '计费月',
  bill_annual: '计费年',
  total: '累计总计',
}

export function paymentPeriodLabel(period: string | null | undefined): string {
  if (!period) return '—'
  return PERIOD_LABELS[period] ?? period
}

export function trafficPeriodLabel(period: string | null | undefined): string {
  if (!period) return '—'
  return TRAFFIC_PERIOD_LABELS[period] ?? period
}

export function modeLabel(mode: string | null | undefined, long = false): string {
  if (!mode) return '—'
  const entry = MODE_LABELS[mode]
  return entry ? (long ? entry.long : entry.short) : mode
}

export function cycleKindLabel(kind: CycleUsageKind): string {
  return CYCLE_KIND_LABELS[kind]
}

export function trafficRowLabel(key: TrafficBreakdownKey): string {
  return BREAKDOWN_LABELS[key]
}

export function trafficRowHint(row: TrafficBreakdownRow): string | undefined {
  if (row.key === 'recent') return 'status.network.traffic.recent'
  if (row.key === 'cal_month' && row.planUnmatchedFallback) {
    return '当前套餐周期无对应计费快照，主展示回退至此项'
  }
  return undefined
}

export function trafficTooltip(t: CycleUsage): string {
  const base = `${cycleKindLabel(t.kind)}：↓${bytes(t.rx)} ↑${bytes(t.tx)}`
  if (t.limit !== null) return `${base} · 计费口径：${modeLabel(t.mode, true)}`
  if (t.planUnmatched && t.planLimit !== null) {
    return `${base} · 套餐额度 ${bytes(t.planLimit)}/${trafficPeriodLabel(t.planPeriod)}（${modeLabel(t.mode)}），因快照无对应周期起点，不套用额度进度条`
  }
  return base
}

export function paymentShortLabel(status: PaymentStatus): string {
  if (status.expired) return '已到期'
  if (status.isToday) return '今天'
  return status.days === 0 ? `${status.hours}h` : `${status.days}天`
}

export function paymentReminderLabel(status: PaymentStatus): string {
  if (status.expired) return `已过 ${status.pastDays} 天`
  if (status.isToday) return '今天到期'
  return status.days === 0 ? `${status.hours} 小时内` : `剩余 ${status.days} 天`
}

const EMPTY_AXIS_LABELS: Record<FilterAxis, string> = {
  tag: '无标签',
  region: '未设地区',
  provider: '未设服务商',
}

const AXIS_LABELS: Record<FilterAxis, string> = {
  tag: '标签',
  region: '地区',
  provider: '服务商',
}

export interface GroupTabItem {
  value: string | null
  label: string
  count: number
}

export function formatGroupTabs(buckets: readonly GroupBucket[], axis: FilterAxis): GroupTabItem[] {
  return buckets.map(b => ({
    value: b.value,
    label: b.value === null ? '全部' : b.value === '' ? EMPTY_AXIS_LABELS[axis] : b.value,
    count: b.count,
  }))
}

export function formatScopeLabel(axis: FilterAxis, selected: string | null): string {
  if (selected === null) return '全部节点'
  if (selected === '') return EMPTY_AXIS_LABELS[axis]
  return `${AXIS_LABELS[axis]}：${selected}`
}

export function formatStackSummary(stacks: { dual: number, v4: number, v6: number }): string {
  return [
    stacks.dual ? `双栈 ${stacks.dual}` : '',
    stacks.v4 ? `仅v4 ${stacks.v4}` : '',
    stacks.v6 ? `仅v6 ${stacks.v6}` : '',
  ].filter(Boolean).join(' · ')
}

export interface TransportBadgeMeta {
  label: string
  cls: string
  title: string
}

export function formatTransportMeta(
  state: TransportState,
  activeWsEndpoint: string,
  pollIntervalMs: number,
): TransportBadgeMeta {
  switch (state) {
    case 'live':
      return { label: 'LIVE', cls: 'on', title: `WebSocket 实时推送中（${activeWsEndpoint}）` }
    case 'polling':
      return { label: 'POLL', cls: 'poll', title: `HTTP 轮询中（每 ${Math.round(pollIntervalMs / 1000)} 秒）` }
    case 'error':
      return { label: 'ERR', cls: '', title: '连接异常，正在自动重试' }
    default:
      return { label: 'SYNC', cls: 'wait', title: '正在连接 Bling 节点快照…' }
  }
}

export function probeRowTitle(p: ProbeSummary): string {
  const parts = [p.target]
  if (p.count === 0) {
    parts.push('尚无采样（ping_count = 0）')
  }
  else {
    parts.push(`平均 ${p.avg === null ? '全丢包' : formatMs(p.avg, 1)}`)
    if (p.min !== null && p.max !== null) parts.push(`范围 ${formatMs(p.min, 1)}–${formatMs(p.max, 1)}`)
    if (p.stddev !== null) parts.push(`σ ${formatMs(p.stddev, 1)}`)
    parts.push(`丢包 ${formatLoss(p.loss)} (${p.lost}/${p.count})`)
  }
  if (p.timestamp) parts.push(`采样 ${formatDateTime(p.timestamp, true)}`)
  return parts.join(' · ')
}

export function availabilityLabel(p: AvailabilityPoint): string {
  if (p.online_percent === null) {
    return `${p.day} (UTC)：空值（无服务端观测或全天在线时长为 0）`
  }
  return `${p.day} (UTC)：在线 ${p.online_percent.toFixed(1)}%`
}

export function resolutionStepLabel(resolution: ResolutionSeconds): string {
  return resolution === 60 ? '1 分钟桶' : '1 小时桶'
}

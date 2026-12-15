import type { BlingNode, PlanCycle, RxTx } from '../api/types.ts'

const DAY_MS = 86_400_000
const BILLING_KEYS: Record<string, 'monthly' | 'annual'> = {
  monthly: 'monthly',
  annual: 'annual',
}
const MONTH_STEP: Record<string, number> = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
}

function validNum(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * Current cumulative minus period-start snapshot.
 * Per Bling spec: if either reading is null, usage is unknown (null), never 0.
 */
export function deltaBytes(current: number | null | undefined, base: number | null | undefined): number | null {
  const c = validNum(current)
  const b = validNum(base)
  if (c === null || b === null) return null
  return Math.max(0, c - b)
}

export function usageSince(total: RxTx | null | undefined, snap: RxTx | null | undefined): RxTx {
  return {
    rx: deltaBytes(total?.rx, snap?.rx),
    tx: deltaBytes(total?.tx, snap?.tx),
  }
}

/** Convert `{ rx, tx }` into billable bytes according to `accounting_mode`. */
export function countedBytes(usage: RxTx, mode: string = 'sum'): number | null {
  const { rx, tx } = usage
  if (mode === 'rx') return rx
  if (mode === 'tx') return tx
  if (rx === null || tx === null) return null
  return mode === 'max' ? Math.max(rx, tx) : rx + tx
}

export function sumRxTx(usage: RxTx): number | null {
  if (usage.rx === null || usage.tx === null) return null
  return usage.rx + usage.tx
}

export interface CycleUsage {
  kind: 'billing_monthly' | 'billing_annual' | 'calendar_month'
  label: string
  /** True when the traffic plan has no matching billing snapshot (quarterly / semi_annual / one_time / missing). */
  fallback: boolean
  /** True when a traffic plan exists with a limit, yet was NOT applied because we fell back to calendar month. */
  planUnmatched: boolean
  planLimit: number | null
  planPeriod: string | null
  rx: number | null
  tx: number | null
  /** Counted usage under `mode` (null if required reading is missing). */
  used: number | null
  /** Applied quota limit (only set when NOT falling back to a different period). */
  limit: number | null
  mode: string
  /** 0..100+ percentage when both `used` and `limit` are known, else null. */
  percent: number | null
}

/**
 * Primary traffic usage for cards & detail quota bar.
 * Never applies a quarterly/semi-annual/one-time quota limit to a calendar-month fallback!
 */
export function cycleUsage(node: BlingNode): CycleUsage {
  const net = node.status?.network
  const total = net?.traffic?.total
  const plan = node.service_plan?.traffic ?? null
  const billingKey = plan?.cycle?.period ? BILLING_KEYS[plan.cycle.period] : undefined
  const billingSnap = billingKey ? net?.snapshots?.billing?.[billingKey] ?? null : null

  const fallback = !billingSnap
  const snap = billingSnap ?? net?.snapshots?.calendar?.month ?? null
  const usage = usageSince(total, snap)
  const rawPlanLimit = plan && typeof plan.limit_bytes === 'number' && Number.isFinite(plan.limit_bytes) && plan.limit_bytes > 0
    ? plan.limit_bytes
    : null
  const mode = plan?.accounting_mode || 'sum'
  const limit = !fallback ? rawPlanLimit : null
  const used = countedBytes(usage, fallback ? 'sum' : mode)
  const kind = fallback ? 'calendar_month' : billingKey === 'annual' ? 'billing_annual' : 'billing_monthly'
  const label = kind === 'billing_monthly' ? '计费月' : kind === 'billing_annual' ? '计费年' : '自然月'

  return {
    kind,
    label,
    fallback,
    planUnmatched: fallback && rawPlanLimit !== null,
    planLimit: rawPlanLimit,
    planPeriod: plan?.cycle?.period ?? null,
    rx: usage.rx,
    tx: usage.tx,
    used,
    limit,
    mode,
    percent: limit !== null && used !== null ? (used / limit) * 100 : null,
  }
}

export function recentUsage(node: BlingNode): RxTx {
  const recent = node.status?.network?.traffic?.recent
  return { rx: validNum(recent?.rx), tx: validNum(recent?.tx) }
}

export function calendarMonthUsage(node: BlingNode): RxTx {
  const net = node.status?.network
  return usageSince(net?.traffic?.total, net?.snapshots?.calendar?.month)
}

export function totalUsage(node: BlingNode): RxTx {
  const total = node.status?.network?.traffic?.total
  return { rx: validNum(total?.rx), tx: validNum(total?.tx) }
}

export interface TrafficBreakdownRow {
  key: string
  label: string
  rx: number | null
  tx: number | null
  sum: number | null
  primary?: boolean
  hint?: string
}

export function trafficBreakdown(node: BlingNode): TrafficBreakdownRow[] {
  const net = node.status?.network
  const total = net?.traffic?.total
  const cal = net?.snapshots?.calendar
  const bill = net?.snapshots?.billing
  const cycle = cycleUsage(node)
  const row = (key: string, label: string, u: RxTx, extra: Partial<TrafficBreakdownRow> = {}): TrafficBreakdownRow => ({
    key,
    label,
    rx: u.rx,
    tx: u.tx,
    sum: sumRxTx(u),
    ...extra,
  })

  const rows: TrafficBreakdownRow[] = [
    row('recent', '近 2 小时', recentUsage(node), { hint: 'status.network.traffic.recent' }),
    row('cal_day', '自然日', usageSince(total, cal?.day)),
    row('cal_month', '自然月', usageSince(total, cal?.month), {
      primary: cycle.kind === 'calendar_month',
      hint: cycle.planUnmatched ? '当前套餐周期无对应计费快照，主展示回退至此项' : undefined,
    }),
    row('cal_year', '自然年', usageSince(total, cal?.year)),
    row('bill_daily', '计费日', usageSince(total, bill?.daily)),
    row('bill_monthly', '计费月', usageSince(total, bill?.monthly), {
      primary: cycle.kind === 'billing_monthly',
    }),
    row('bill_annual', '计费年', usageSince(total, bill?.annual), {
      primary: cycle.kind === 'billing_annual',
    }),
    row('total', '累计总计', totalUsage(node)),
  ]
  return rows
}

export interface AggregatedRxTx {
  rx: number | null
  tx: number | null
  rxKnown: number
  txKnown: number
  totalNodes: number
}

/** Aggregate RxTx across nodes without hiding missing readings. */
export function aggregateRxTx(items: readonly RxTx[]): AggregatedRxTx {
  let rx = 0
  let tx = 0
  let rxKnown = 0
  let txKnown = 0
  for (const item of items) {
    if (item.rx !== null) { rx += item.rx; rxKnown++ }
    if (item.tx !== null) { tx += item.tx; txKnown++ }
  }
  return {
    rx: rxKnown > 0 ? rx : null,
    tx: txKnown > 0 ? tx : null,
    rxKnown,
    txKnown,
    totalNodes: items.length,
  }
}

// ---- Cycle instant math (payment expiry & traffic reset) ----

export interface ParsedCycleDate {
  year: number | null
  /** 1..12 */
  month: number
  /** 1..31 */
  day: number
}

/** Parse `MMDD`, `YYMMDD`, or `YYYYMMDD` integer. */
export function parseCycleDate(n: number | null | undefined): ParsedCycleDate | null {
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return null
  const day = n % 100
  const month = Math.floor(n / 100) % 100
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  if (n <= 9999) return { year: null, month, day }
  const y = Math.floor(n / 10000)
  if (n <= 999999) return { year: 2000 + y, month, day }
  if (y < 1970 || y > 9999) return null
  return { year: y, month, day }
}

/**
 * UTC midnight of the clamped target date MINUS `offset_ms`.
 * Positive `offset_ms` shifts the instant earlier; negative shifts it later.
 * Does NOT add `metadata.timezone_offset_ms`.
 */
export function cycleInstant(year: number, monthIndex: number, day: number, offsetMs: number | null | undefined): number {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const offset = typeof offsetMs === 'number' && Number.isFinite(offsetMs) ? offsetMs : 0
  return Date.UTC(year, monthIndex, Math.min(day, lastDay)) - offset
}

export interface ResolvedCycle {
  /** Exact UTC epoch ms (for `one_time`, may be in the past). */
  atMs: number
  recurring: boolean
  /** True only for `one_time` plans whose instant is `<= nowMs`. */
  expired: boolean
}

export function resolveCycle(cycle: PlanCycle | null | undefined, nowMs: number): ResolvedCycle | null {
  if (!cycle) return null
  const date = parseCycleDate(cycle.date)
  if (!date) return null
  if (cycle.period === 'one_time') {
    if (date.year === null) return null
    const atMs = cycleInstant(date.year, date.month - 1, date.day, cycle.offset_ms)
    return { atMs, recurring: false, expired: atMs <= nowMs }
  }
  const step = MONTH_STEP[cycle.period]
  if (!step) return null
  const ref = new Date(nowMs)
  const baseYear = ref.getUTCFullYear()
  const baseMonth = ref.getUTCMonth()
  for (let k = -2; k <= 24; k++) {
    const index = baseMonth + k
    const year = baseYear + Math.floor(index / 12)
    const month = ((index % 12) + 12) % 12
    if ((((month - (date.month - 1)) % step) + step) % step !== 0) continue
    const atMs = cycleInstant(year, month, date.day, cycle.offset_ms)
    // Reaching the exact millisecond enters the new cycle, so strictly `> nowMs`.
    if (atMs > nowMs) return { atMs, recurring: true, expired: false }
  }
  return null
}

/** Next future occurrence in epoch ms; returns null for expired `one_time` or invalid cycles. */
export function nextCycleTime(cycle: PlanCycle | null | undefined, nowMs: number): number | null {
  const res = resolveCycle(cycle, nowMs)
  return res && !res.expired ? res.atMs : null
}

export interface PaymentStatus {
  atMs: number
  recurring: boolean
  expired: boolean
  autoRenew: boolean
  /** Remaining whole days (0 means within 24h; negative means expired). */
  days: number
  /** True when `atMs` is on the same local calendar day as `nowMs` and not expired. */
  isToday: boolean
  /** Short badge label. */
  shortLabel: string
  /** Reminder card label. */
  reminderLabel: string
}

export function paymentStatus(node: BlingNode, nowMs = Date.now()): PaymentStatus | null {
  const payment = node.service_plan?.payment
  if (!payment) return null
  const resolved = resolveCycle(payment.cycle, nowMs)
  if (!resolved) return null
  const diff = resolved.atMs - nowMs
  const autoRenew = Boolean(payment.auto_renew)
  if (resolved.expired) {
    const pastDays = Math.max(1, Math.floor((nowMs - resolved.atMs) / DAY_MS))
    return {
      atMs: resolved.atMs,
      recurring: false,
      expired: true,
      autoRenew,
      days: -pastDays,
      isToday: false,
      shortLabel: '已到期',
      reminderLabel: `已过 ${pastDays} 天`,
    }
  }
  const nowDate = new Date(nowMs)
  const targetDate = new Date(resolved.atMs)
  const isToday = nowDate.getFullYear() === targetDate.getFullYear()
    && nowDate.getMonth() === targetDate.getMonth()
    && nowDate.getDate() === targetDate.getDate()
  const days = Math.floor(diff / DAY_MS)
  const hours = Math.max(1, Math.ceil(diff / 3_600_000))
  const shortLabel = isToday ? '今天' : days === 0 ? `${hours}h` : `${days}天`
  const reminderLabel = isToday ? '今天到期' : days === 0 ? `${hours} 小时内` : `剩余 ${days} 天`
  return {
    atMs: resolved.atMs,
    recurring: resolved.recurring,
    expired: false,
    autoRenew,
    days,
    isToday,
    shortLabel,
    reminderLabel,
  }
}

export interface ExpiringEntry {
  node: BlingNode
  status: PaymentStatus
}

export function expiryReminders(nodes: readonly BlingNode[], reminderDays: number, nowMs = Date.now()) {
  const days = Number.isFinite(reminderDays) ? Math.min(365, Math.max(0, Math.floor(reminderDays))) : 0
  const upcoming: ExpiringEntry[] = []
  const expired: ExpiringEntry[] = []
  if (days <= 0) return { days: 0, upcoming, expired }

  const horizon = nowMs + days * DAY_MS
  for (const node of nodes) {
    const status = paymentStatus(node, nowMs)
    if (!status) continue
    if (status.expired) expired.push({ node, status })
    else if (status.atMs <= horizon) upcoming.push({ node, status })
  }
  upcoming.sort((a, b) => a.status.atMs - b.status.atMs)
  expired.sort((a, b) => b.status.atMs - a.status.atMs)
  return { days, upcoming, expired }
}

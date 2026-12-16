import type { BlingNode, RxTx } from '../types/api.ts'

const BILLING_KEYS: Record<string, 'monthly' | 'annual'> = {
  monthly: 'monthly',
  annual: 'annual',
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

export type CycleUsageKind = 'billing_monthly' | 'billing_annual' | 'calendar_month'

export interface CycleUsage {
  kind: CycleUsageKind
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
  const kind: CycleUsageKind = fallback ? 'calendar_month' : billingKey === 'annual' ? 'billing_annual' : 'billing_monthly'

  return {
    kind,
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

export type TrafficBreakdownKey =
  | 'recent'
  | 'cal_day'
  | 'cal_month'
  | 'cal_year'
  | 'bill_daily'
  | 'bill_monthly'
  | 'bill_annual'
  | 'total'

export interface TrafficBreakdownRow {
  key: TrafficBreakdownKey
  rx: number | null
  tx: number | null
  sum: number | null
  primary?: boolean
  planUnmatchedFallback?: boolean
}

export function trafficBreakdown(node: BlingNode): TrafficBreakdownRow[] {
  const net = node.status?.network
  const total = net?.traffic?.total
  const cal = net?.snapshots?.calendar
  const bill = net?.snapshots?.billing
  const cycle = cycleUsage(node)
  const row = (
    key: TrafficBreakdownKey,
    u: RxTx,
    extra: Pick<TrafficBreakdownRow, 'primary' | 'planUnmatchedFallback'> = {},
  ): TrafficBreakdownRow => ({
    key,
    rx: u.rx,
    tx: u.tx,
    sum: sumRxTx(u),
    ...extra,
  })

  return [
    row('recent', recentUsage(node)),
    row('cal_day', usageSince(total, cal?.day)),
    row('cal_month', usageSince(total, cal?.month), {
      primary: cycle.kind === 'calendar_month',
      planUnmatchedFallback: cycle.planUnmatched,
    }),
    row('cal_year', usageSince(total, cal?.year)),
    row('bill_daily', usageSince(total, bill?.daily)),
    row('bill_monthly', usageSince(total, bill?.monthly), {
      primary: cycle.kind === 'billing_monthly',
    }),
    row('bill_annual', usageSince(total, bill?.annual), {
      primary: cycle.kind === 'billing_annual',
    }),
    row('total', totalUsage(node)),
  ]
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

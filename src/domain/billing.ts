import {
  DAY,
  type Cycle,
  type Pair,
  type Period,
  type Reading,
  type Server,
  type Accounting,
} from '../contract/bling'

export const months: Record<Period, number> = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
  one_time: 0,
}
export interface Bounds {
  start: Reading
  end: number
}

// Calculate the occurrence from its month ordinal, not from the last (possibly clamped) occurrence.
export function periodAt(cycle: Cycle | null | undefined, at: number): Bounds | null {
  if (!cycle || !Number.isFinite(at)) return null
  const { date, period } = cycle,
    offset = cycle.offset_ms ?? 0,
    step = months[period]
  const y = Math.trunc(date / 10000),
    m = (Math.trunc(date / 100) % 100) - 1,
    d = date % 100
  if (!Number.isInteger(date) || m < 0 || m > 11 || d < 1 || d > 31 || step === undefined) return null
  function boundary(month: number) {
    const last = new Date(Date.UTC(2000, month + 1, 0)).getUTCDate()
    return Date.UTC(2000, month, Math.min(d, last)) - offset
  }
  if (step === 0)
    return y && y <= 9999 ? { start: null, end: boundary((y < 100 ? y : y - 2000) * 12 + m) } : null
  const reference = new Date(at + offset)
  const index = (reference.getUTCFullYear() - 2000) * 12 + reference.getUTCMonth()
  let current = m + Math.floor((index - m) / step) * step
  if (boundary(current) > at) current -= step
  return { start: boundary(current), end: boundary(current + step) }
}
export function estimate(n: Server, at: number, today = Date.now()) {
  const plan = n.service_plan.payment
  if (!plan || !(plan.price > 0)) return null
  const term = periodAt(plan.cycle, today)
  if (!term || term.start === null || at >= term.end) return null
  const cycleDays = (term.end - term.start) / DAY
  const days = Math.min(cycleDays, Math.ceil((term.end - at) / DAY))
  return {
    days,
    cycleDays,
    expiry: new Date(term.end),
    currency: plan.currency,
    price: plan.price,
    amount: (plan.price * days) / cycleDays,
  }
}
export function invoice(n: Server, at = Date.now()) {
  const plan = n.service_plan.payment
  const term = periodAt(plan?.cycle, at)
  const count = plan && months[plan.cycle.period]
  const monthly = plan && count ? plan.price / count : null
  const cores = n.host.cpu.logical_cores
  return {
    plan,
    term,
    monthly,
    perCore: monthly !== null && cores ? monthly / cores : null,
    left: term
      ? term.end <= at
        ? Math.min(-1, Math.floor((term.end - at) / DAY))
        : Math.ceil((term.end - at) / DAY)
      : null,
    value: estimate(n, at, at),
  }
}
export function renewals(n: Server, from: number, to: number) {
  const plan = n.service_plan.payment,
    times: number[] = []
  if (!plan || !months[plan.cycle.period]) return times
  let at = from
  while (at < to) {
    const tick = periodAt(plan.cycle, at)?.end
    if (tick == null || tick <= at || tick >= to) break
    times.push(tick)
    at = tick
  }
  return times
}
export function sum(a: Reading, b: Reading): Reading {
  return a == null || b == null ? null : a + b
}
export const both = (p: Pair) => sum(p.rx, p.tx)
export function charged(p: Pair, mode: Accounting) {
  if (mode === 'rx' || mode === 'tx') return p[mode]
  if (mode === 'max') return p.rx == null || p.tx == null ? null : Math.max(p.rx, p.tx)
  return both(p)
}
export function since(total: Pair, base?: Pair): Pair {
  const diff = (k: keyof Pair) => {
    const high = total[k],
      low = base?.[k]
    return high == null || low == null || high < low ? null : high - low
  }
  return { rx: diff('rx'), tx: diff('tx') }
}
export function quota(n: Server) {
  const plan = n.service_plan.traffic
  const { snapshots, traffic } = n.status.network
  const period = plan?.cycle.period
  const anchor = period === 'monthly' || period === 'annual' ? snapshots.billing[period] : undefined
  const applies = !!anchor && (anchor.rx != null || anchor.tx != null)
  const flow = since(traffic.total, applies ? anchor : snapshots.calendar.month)
  const mode = applies && plan ? plan.accounting_mode : 'sum'
  const limit = applies && plan && plan.limit_bytes > 0 ? plan.limit_bytes : null
  const used = charged(flow, mode)
  const ratio = limit != null && used != null ? (100 * used) / limit : null
  return {
    flow,
    mode,
    limit,
    used,
    ratio,
    period: applies ? period : null,
    remaining: limit != null && used != null ? Math.max(0, limit - used) : null,
  }
}

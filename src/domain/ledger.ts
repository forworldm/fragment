import { DAY, type Reading, type Server } from '../contract/bling'
import { estimate, invoice, renewals } from './billing'
import { groupOf } from './signal'

export interface Bid {
  at: Date
  to: string
  rate: Reading
  ask: Reading
}
export function valuation(n: Server, input: Bid, now = Date.now()) {
  const plan = n.service_plan.payment
  const at = new Date(now)
  at.setFullYear(input.at.getFullYear(), input.at.getMonth(), input.at.getDate())
  const r = Number.isFinite(at.getTime()) ? estimate(n, at.getTime(), now) : null
  const rate = input.rate != null && input.rate > 0 ? input.rate : null
  const value = r ? r.amount * (rate ?? 1) : null
  const shown = rate ? input.to.trim() || '?' : (plan?.currency ?? '')
  const premium = value != null && input.ask != null && input.ask >= 0 ? input.ask - value : null
  const reason = !plan
    ? 'no-plan'
    : plan.price === 0
      ? 'free'
      : plan.cycle.period === 'one_time'
        ? 'once'
        : 'outside'
  return {
    r,
    value,
    reason,
    shown,
    premium,
    premiumPct: premium != null && value ? (100 * premium) / value : null,
  } as const
}
export type Valuation = ReturnType<typeof valuation> & { why: string }
export type Amounts = Map<string, number>
export type Renewal = { node: Server; currency: string; amount: number; at: number }
export type Month = { month: number; year: number; items: Renewal[]; sums: Amounts }
function add(sums: Amounts, cur: string, v: Reading) {
  if (v != null) sums.set(cur, (sums.get(cur) ?? 0) + v)
}
export function ledger(nodes: Server[], at: number) {
  const now = new Date(at),
    year = now.getUTCFullYear(),
    month = now.getUTCMonth()
  const until = Date.UTC(year, month + 12, 1)
  const months: Month[] = Array.from({ length: 12 }, (_, i) => ({
    year: year + Math.floor((month + i) / 12),
    month: 1 + ((month + i) % 12),
    items: [],
    sums: new Map(),
  }))
  const monthly: Amounts = new Map(),
    annual: Amounts = new Map(),
    remaining: Amounts = new Map(),
    soon: Amounts = new Map(),
    next: Amounts = new Map()
  const upcoming: Renewal[] = []
  const rows = nodes.map((n) => ({ n, ...invoice(n, at) }))
  for (const row of rows) {
    const { n, plan } = row
    if (!plan || plan.price <= 0) continue
    const { currency, price } = plan
    if (row.monthly != null) {
      add(monthly, currency, row.monthly)
      add(annual, currency, 12 * row.monthly)
    }
    if (row.value) add(remaining, currency, row.value.amount)
    for (const tick of renewals(n, at, Date.UTC(year, month + 13, 1))) {
      const date = new Date(tick)
      const item = { node: n, currency, at: tick, amount: price }
      upcoming.push(item)
      if (tick >= until) continue
      const slot = months[(date.getUTCFullYear() - year) * 12 + date.getUTCMonth() - month]
      slot.items.push(item)
      add(slot.sums, currency, price)
    }
  }
  upcoming.sort((a, b) => a.at - b.at)
  const nearest = upcoming.filter((r) => r.at === upcoming[0]?.at),
    within = upcoming.filter((r) => r.at <= at + 30 * DAY)
  for (const item of nearest) add(next, item.currency, item.amount)
  for (const item of within) add(soon, item.currency, item.amount)
  return {
    rows,
    months,
    monthly,
    annual,
    remaining,
    next,
    nearest,
    soon,
    soonCount: new Set(within.map((r) => r.node.id)).size,
  }
}
export type Ledger = ReturnType<typeof ledger>
export function groups(ledger: Ledger, currency: string) {
  const amounts: Amounts = new Map(),
    members = new Map<string, Server[]>()
  for (const { n, monthly, plan } of ledger.rows) {
    if (!monthly || plan?.currency !== currency) continue
    const key = groupOf(n)
    add(amounts, key, monthly)
    members.set(key, [...(members.get(key) ?? []), n])
  }
  const slices = [...amounts]
    .sort((a, b) => b[1] - a[1])
    .map(([group, amount]) => ({ group, amount, members: members.get(group)!, other: false }))
  if (slices.length > 3) {
    const rest = slices.splice(3)
    slices.push({
      group: '',
      other: true,
      amount: rest.reduce((a, b) => a + b.amount, 0),
      members: rest.flatMap((s) => s.members),
    })
  }
  return slices.map((s) => ({ ...s, percent: (100 * s.amount) / ledger.monthly.get(currency)! }))
}

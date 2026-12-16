import { DAY_MS, HOUR_MS, MAX_EXPIRY_REMINDER_DAYS } from '../config/constants.ts'
import type { BlingNode, PlanCycle } from '../types/api.ts'

const MONTH_STEP: Record<string, number> = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
}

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
  /** Remaining ceiling hours when `days === 0` and not expired. */
  hours: number
  /** Whole days elapsed since expiry (>= 1) when expired, else 0. */
  pastDays: number
  /** True when `atMs` is on the same local calendar day as `nowMs` and not expired. */
  isToday: boolean
}

export function paymentStatus(node: BlingNode, nowMs = Date.now()): PaymentStatus | null {
  const payment = node.service_plan?.payment
  if (!payment) return null
  const resolved = resolveCycle(payment.cycle, nowMs)
  if (!resolved) return null
  const autoRenew = Boolean(payment.auto_renew)
  if (resolved.expired) {
    const pastDays = Math.max(1, Math.floor((nowMs - resolved.atMs) / DAY_MS))
    return {
      atMs: resolved.atMs,
      recurring: false,
      expired: true,
      autoRenew,
      days: -pastDays,
      hours: 0,
      pastDays,
      isToday: false,
    }
  }
  const diff = resolved.atMs - nowMs
  const nowDate = new Date(nowMs)
  const targetDate = new Date(resolved.atMs)
  const isToday = nowDate.getFullYear() === targetDate.getFullYear()
    && nowDate.getMonth() === targetDate.getMonth()
    && nowDate.getDate() === targetDate.getDate()
  return {
    atMs: resolved.atMs,
    recurring: resolved.recurring,
    expired: false,
    autoRenew,
    days: Math.floor(diff / DAY_MS),
    hours: Math.max(1, Math.ceil(diff / HOUR_MS)),
    pastDays: 0,
    isToday,
  }
}

export interface ExpiringEntry {
  node: BlingNode
  status: PaymentStatus
}

export function expiryReminders(nodes: readonly BlingNode[], reminderDays: number, nowMs = Date.now()) {
  const days = Number.isFinite(reminderDays)
    ? Math.min(MAX_EXPIRY_REMINDER_DAYS, Math.max(0, Math.floor(reminderDays)))
    : 0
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

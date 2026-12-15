const UNITS = ['B', 'K', 'M', 'G', 'T', 'P'] as const
const MIB_UNITS = ['MiB', 'GiB', 'TiB', 'PiB'] as const

const unitOf = (n: number) => Math.min(Math.floor(Math.log(n) / Math.log(1024)), UNITS.length - 1)

/** 1024-based compact byte formatter (null/NaN => '—'). */
export function bytes(n: number | null | undefined, digits?: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  if (n < 1) return '0B'
  const i = unitOf(n)
  const v = n / 1024 ** i
  return `${v.toFixed(i === 0 ? 0 : (digits ?? (v >= 100 ? 0 : v >= 10 ? 1 : 2)))}${UNITS[i]}`
}

/** Format Bling traffic history values (given in MiB, 1 MiB = 1,048,576 bytes). */
export function formatMiB(mib: number | null | undefined, compact = false): string {
  if (mib === null || mib === undefined || !Number.isFinite(mib)) return '—'
  if (mib <= 0) return compact ? '0' : '0 MiB'
  let i = 0
  let v = mib
  while (v >= 1024 && i < MIB_UNITS.length - 1) {
    v /= 1024
    i++
  }
  const unit = compact ? MIB_UNITS[i]!.replace('iB', '') : ` ${MIB_UNITS[i]}`
  const d = compact
    ? (v >= 100 ? 0 : v >= 10 ? 1 : v >= 1 ? 1 : 2)
    : (v >= 100 ? 1 : 2)
  return `${Number(v.toFixed(d))}${unit}`
}

/** "used/total", sharing a unit when both are in the same tier; handles nulls honestly. */
export function pair(used: number | null | undefined, total: number | null | undefined): string {
  const hasUsed = typeof used === 'number' && Number.isFinite(used)
  const hasTotal = typeof total === 'number' && Number.isFinite(total)
  if (!hasUsed && !hasTotal) return '—'
  if (!hasUsed) return `—/${bytes(total)}`
  if (!hasTotal) return `${bytes(used)}/—`
  if (used > 0 && total > 0 && unitOf(used) === unitOf(total)) {
    const i = unitOf(total)
    const f = (n: number) => (n / 1024 ** i).toFixed(i === 0 ? 0 : 1)
    return `${f(used)}/${f(total)}${UNITS[i]}`
  }
  return `${bytes(used)}/${bytes(total)}`
}

export function rate(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return `${bytes(n, 1)}/s`
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return `${n.toFixed(digits)}%`
}

export function formatLoad(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return n.toFixed(2)
}

export function formatMs(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return `${digits > 0 ? n.toFixed(digits) : Math.round(n)}ms`
}

export function formatLoss(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  if (n > 0 && n < 1) return '<1%'
  return `${Number(n.toFixed(n >= 10 ? 0 : 1))}%`
}

export function uptime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  const seconds = Math.floor(ms / 1000)
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d}天${h}时`
  if (h > 0) return `${h}时${m}分`
  return `${m}分`
}

export function ago(diffMs: number | null | undefined): string {
  if (diffMs === null || diffMs === undefined || !Number.isFinite(diffMs)) return '未知'
  const s = Math.max(0, Math.floor(diffMs / 1000))
  if (s < 60) return '刚刚'
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`
  return `${Math.floor(s / 86400)} 天前`
}

/** Format a load window in ms: `60000` -> `1m` (short) or `1 分钟` (long). */
export function formatWindow(periodMs: number, long = false): string {
  if (periodMs % 3_600_000 === 0) {
    const h = periodMs / 3_600_000
    return long ? `${h} 小时` : `${h}h`
  }
  if (periodMs % 60_000 === 0) {
    const m = periodMs / 60_000
    return long ? `${m} 分钟` : `${m}m`
  }
  if (periodMs % 1000 === 0) {
    const s = periodMs / 1000
    return long ? `${s} 秒` : `${s}s`
  }
  return `${periodMs}ms`
}

export function formatTzOffset(offsetMs: number | null | undefined): string {
  if (offsetMs === null || offsetMs === undefined || !Number.isFinite(offsetMs)) return '—'
  const sign = offsetMs >= 0 ? '+' : '-'
  const totalMin = Math.round(Math.abs(offsetMs) / 60_000)
  const h = String(Math.floor(totalMin / 60)).padStart(2, '0')
  const m = String(totalMin % 60).padStart(2, '0')
  return `UTC${sign}${h}:${m}`
}

const MONEY = new Map<string, Intl.NumberFormat>()

export function money(amount: number, currency: string): string {
  const code = (currency || '').trim().toUpperCase()
  if (!code) return String(Number(amount.toFixed(2)))
  try {
    let fmt = MONEY.get(code)
    if (!fmt) {
      fmt = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: code, maximumFractionDigits: 2 })
      MONEY.set(code, fmt)
    }
    return fmt.format(amount)
  }
  catch {
    return `${currency} ${amount.toFixed(2)}`.trim()
  }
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

export function paymentPeriodLabel(period: string | null | undefined): string {
  if (!period) return '—'
  return PERIOD_LABELS[period] ?? period
}

export function trafficPeriodLabel(period: string | null | undefined): string {
  if (!period) return '—'
  return TRAFFIC_PERIOD_LABELS[period] ?? period
}

const MODE_LABELS: Record<string, { short: string, long: string }> = {
  sum: { short: '双向', long: '收发合计 (sum)' },
  max: { short: '较大', long: '收发取较大值 (max)' },
  tx: { short: '出向', long: '仅发送 (tx)' },
  rx: { short: '入向', long: '仅接收 (rx)' },
}

export function modeLabel(mode: string | null | undefined, long = false): string {
  if (!mode) return '—'
  const entry = MODE_LABELS[mode]
  return entry ? (long ? entry.long : entry.short) : mode
}

export function osName(name: string | null | undefined): string {
  if (!name) return ''
  return name.replace('GNU/Linux ', '').replace(/\s*\([^)]*\)\s*$/, '').trim()
}

export function cpuName(name: string | null | undefined): string {
  if (!name) return ''
  return name
    .replace(/\((R|TM|r|tm)\)/g, '')
    .replace(/\s+(CPU|Processor)\b/g, '')
    .replace(/\s+\d+-Core\b/g, '')
    .replace(/\s+@.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---- Date / time & chart axes ----

const pad = (n: number) => String(n).padStart(2, '0')

export function formatDateTime(ms: number | null | undefined, withSeconds = false): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'
  const d = new Date(ms)
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base
}

export function formatUtcExact(ms: number): string {
  const iso = new Date(ms).toISOString().replace('T', ' ').replace('Z', '')
  return `${iso.endsWith('.000') ? iso.slice(0, -4) : iso} UTC`
}

export function formatShortDate(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatIsoDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function clockFor(hours: number): (ms: number) => string {
  return (ms: number) => {
    const d = new Date(ms)
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
    return hours <= 24 ? hm : `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hm}`
  }
}

export function tickClock(ticks: readonly number[], hours: number): (ms: number) => string {
  const isMidnight = (t: number) => {
    const d = new Date(t)
    return d.getHours() === 0 && d.getMinutes() === 0
  }
  if (ticks.length > 0 && ticks.every(isMidnight)) {
    return (ms: number) => {
      const d = new Date(ms)
      return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
    }
  }
  return clockFor(hours)
}

export function utcDayLabel(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function utcDayTick(ms: number): string {
  return new Date(ms).toISOString().slice(5, 10).replace('-', '/')
}

const DAY_MIN = 1440
const TICK_STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720,
  DAY_MIN, 2 * DAY_MIN, 3 * DAY_MIN, 7 * DAY_MIN, 14 * DAY_MIN,
  30 * DAY_MIN, 60 * DAY_MIN, 90 * DAY_MIN, 120 * DAY_MIN,
].map(m => m * 60_000)

/** Ticks on round clock values (local or UTC midnight phase). */
export function timeTicks(from: number, to: number, count = 5, utc = false): number[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return []
  const step = TICK_STEPS.find(s => (to - from) / s <= count) ?? TICK_STEPS.at(-1)!
  const zone = utc ? 0 : new Date(from).getTimezoneOffset() * 60_000
  const ticks: number[] = []
  for (let t = Math.ceil((from - zone) / step) * step + zone; t <= to; t += step) {
    ticks.push(t)
  }
  return ticks
}

const LADDER: Record<10 | 1024, readonly number[]> = {
  10: [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10],
  1024: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024],
}

/** Zero-anchored axis top whose quarters are clean round numbers. */
export function axisTop(max: number, floor: number, base: 10 | 1024 = 10, cap = Infinity): number {
  const safeMax = Number.isFinite(max) ? max : 0
  const target = Math.min(cap, Math.max(safeMax, floor)) / 4
  if (target <= 0) return floor
  const scale = base ** Math.floor(Math.log(target) / Math.log(base))
  const step = LADDER[base].map(m => m * scale).find(n => n >= target)
  return Math.min(cap, (step ?? target) * 4)
}

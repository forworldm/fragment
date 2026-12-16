import { DAY_SECONDS, HOUR_MS, MINUTE_MS, SECOND_MS } from '../config/constants.ts'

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
  const seconds = Math.floor(ms / SECOND_MS)
  const d = Math.floor(seconds / DAY_SECONDS)
  const h = Math.floor((seconds % DAY_SECONDS) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d}天${h}时`
  if (h > 0) return `${h}时${m}分`
  return `${m}分`
}

export function ago(diffMs: number | null | undefined): string {
  if (diffMs === null || diffMs === undefined || !Number.isFinite(diffMs)) return '未知'
  const s = Math.max(0, Math.floor(diffMs / SECOND_MS))
  if (s < 60) return '刚刚'
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`
  if (s < DAY_SECONDS) return `${Math.floor(s / 3600)} 小时前`
  return `${Math.floor(s / DAY_SECONDS)} 天前`
}

/** Format a load window in ms: `60000` -> `1m` (short) or `1 分钟` (long). */
export function formatWindow(periodMs: number, long = false): string {
  if (periodMs % HOUR_MS === 0) {
    const h = periodMs / HOUR_MS
    return long ? `${h} 小时` : `${h}h`
  }
  if (periodMs % MINUTE_MS === 0) {
    const m = periodMs / MINUTE_MS
    return long ? `${m} 分钟` : `${m}m`
  }
  if (periodMs % SECOND_MS === 0) {
    const s = periodMs / SECOND_MS
    return long ? `${s} 秒` : `${s}s`
  }
  return `${periodMs}ms`
}

export function formatTzOffset(offsetMs: number | null | undefined): string {
  if (offsetMs === null || offsetMs === undefined || !Number.isFinite(offsetMs)) return '—'
  const sign = offsetMs >= 0 ? '+' : '-'
  const totalMin = Math.round(Math.abs(offsetMs) / MINUTE_MS)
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

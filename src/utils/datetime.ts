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

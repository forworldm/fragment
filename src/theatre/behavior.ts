import type { Reading, ResourcePoint, Server } from '../contract/bling'
import type { Limits } from '../contract/site'
import { reach, uptime } from '../domain/signal'

export type Mood = 'offline' | 'call' | 'alert' | 'busy' | 'work' | 'idle'
export const MOOD_LABEL: Record<Mood, string> = {
  offline: '离线休眠',
  call: '领导来电',
  alert: '忙到冒汗',
  busy: '有点吃紧',
  work: '认真工作',
  idle: '带薪摸鱼',
}
export const thresholds: Limits = { cpu: 80, ram: 80, disk: 90 }
const minute = 60000
class Shift {
  history = new Map<number, Reading>()
  online: boolean | null = null
  cpu: Reading = null
  uptime: Reading = null
  boot: Reading = null
  idleSince: Reading = null
  alertSince: Reading = null
  current = -1
  sum = 0
  samples = 0
  lastReport = -1
  lastSeen = 0
  mood: Mood = 'work'
  loss = false
  started = false
  announced = new Set<string>()
  events = new Map<string, number>()
  observe(n: Server, now: number) {
    const previous = this.lastSeen
    const newReport =
      this.lastReport !== n.client_timestamp ||
      this.online !== reach(n) ||
      this.cpu !== n.status.resources.cpu.total_pct
    if (newReport) this.lastSeen = now
    this.started = true
    this.online = reach(n)
    this.cpu = n.status.resources.cpu.total_pct
    this.uptime = uptime(n)
    this.boot = n.host.platform.boot_time
    const slot = now - (now % minute)
    if (this.current !== slot)
      for (const t of this.history.keys()) if (t < slot - 60 * minute) this.history.delete(t)
    if (this.online !== true || this.cpu == null || (newReport && now - previous > 2 * minute)) {
      this.idleSince = this.alertSince = null
      this.samples = this.sum = 0
      this.history.set(slot, null)
    }
    if (newReport) this.lastReport = n.client_timestamp
    if (this.online !== true || this.cpu == null) return
    if (newReport && this.current !== slot) {
      this.current = slot
      this.samples = this.sum = 0
    }
    if (newReport) {
      this.sum += this.cpu
      this.samples++
      this.history.set(slot, this.sum / this.samples)
    }
    this.idleSince = this.cpu < 5 ? (this.idleSince ?? now) : null
    this.alertSince = this.cpu >= thresholds.cpu ? (this.alertSince ?? now) : null
  }
  seed(points: ResourcePoint[], now: number) {
    const minuteStart = now - (now % minute)
    for (const p of points)
      if (p.at_ms < minuteStart && p.at_ms >= minuteStart - 60 * minute)
        this.history.set(p.at_ms, p.cpu_percent)
    // Timers can be backdated only along a contiguous run of finished minute buckets.
    function start(track: Shift, current: Reading, ok: (v: number) => boolean) {
      if (current == null || current < minuteStart) return current
      let result = current
      for (let t = minuteStart - minute; t >= minuteStart - 60 * minute; t -= minute) {
        const v = track.history.get(t)
        if (v == null || !ok(v)) break
        result = t
      }
      return result
    }
    this.idleSince = start(this, this.idleSince, (v) => v < 5)
    this.alertSince = start(this, this.alertSince, (v) => v >= thresholds.cpu)
  }
}
const shifts = new Map<string, Shift>()
export function trackOf(id: string) {
  if (!shifts.has(id)) shifts.set(id, new Shift())
  return shifts.get(id)!
}
export function prune(active: Set<string>) {
  for (const id of shifts.keys()) if (!active.has(id)) shifts.delete(id)
}
export function moodOf(id: string, now = Date.now()): Mood {
  const t = trackOf(id)
  if (t.online === false) return 'offline'
  if (t.cpu == null || t.online == null) return 'work'
  if (t.alertSince != null) return now - t.alertSince >= minute ? 'call' : 'alert'
  if (t.cpu >= thresholds.cpu * 0.75) return 'busy'
  return t.idleSince != null && now - t.idleSince >= 10 * minute ? 'idle' : 'work'
}
export function curve(id: string) {
  const t = trackOf(id),
    now = Date.now(),
    start = now - (now % minute)
  return Array.from({ length: 30 }, (_, i) => t.history.get(start - (29 - i) * minute) ?? NaN)
}

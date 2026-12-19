import type { Probe, Server } from '../../contract/bling'
import { invoice, quota } from '../../domain/billing'
import { stats } from '../../domain/signal'
import { day, due } from '../format'

export const PLANT_LABEL = ['发芽', '小苗', '长大', '开花']
export const SNACK_LABEL = ['满', '半', '少', '空']
export function plantStage(age: number) {
  const days = age / 86400
  return days < 7 ? 0 : days < 30 ? 1 : days < 100 ? 2 : 3
}
export function snackLevel(n: Server) {
  const used = quota(n).ratio
  return { used, frame: used == null || used < 40 ? 0 : used < 70 ? 1 : used < 90 ? 2 : 3 }
}
export function expiry(n: Server) {
  const { term, left } = invoice(n)
  const date = term ? new Date(term.end) : null
  return {
    date,
    days: left ?? 0,
    urgent: left != null && left <= 7,
    label: date ? `${day(date)} · ${due(left)}` : '暂无到期日',
  }
}
export const darkScheme = () => document.documentElement.dataset.theme === 'dark'
export const roomNight = (dark: boolean, now = new Date()) => dark || now.getHours() < 6 || now.getHours() >= 19
const routine = ['snack', 'game', 'tv', 'snack', 'out', 'game', 'tv'] as const
export function activity(now: number, seed: number, guest: boolean) {
  return guest ? 'game' : routine[Math.floor(now / 40000 + seed) % routine.length]
}
export type Activity = ReturnType<typeof activity>
export type Lamp = Probe
export type LampTone = 'off' | 'bad' | 'warn' | 'ok'
export function lampTone(p: Lamp | null): LampTone {
  if (!p) return 'off'
  const { latency, loss } = stats(p)
  if (loss === null) return 'off'
  if (loss >= 5 || latency == null || latency >= 200) return 'bad'
  return latency >= 100 ? 'warn' : 'ok'
}

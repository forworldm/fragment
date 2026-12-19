import type { Mood } from '../../theatre/behavior'
import type { DeskPose } from './desk'

export const AT_DESK: ReadonlySet<Mood> = new Set(['work', 'busy', 'alert', 'call'])

export function deskPose(mood: Mood, now: number, seed: number): DeskPose {
  const t = now + seed * 7919
  if (mood === 'busy' || mood === 'alert' || mood === 'call') {
    if (t % 5000 < 1600) return 'busy'
    return Math.floor(t / 110) % 2 ? 'typeB' : 'typeA'
  }
  if (t % 90_000 < 3500) return 'stretch'
  if (t % 3200 >= 2400) return 'typeA'
  return Math.floor(t / 180) % 2 ? 'typeB' : 'typeA'
}

export type Errand = 'coffee' | 'stroll' | 'visit' | 'toilet'

export const ERRAND_LINE: Record<Errand, string> = {
  coffee: '',
  stroll: '出去转转。',
  visit: '来串个门～',
  toilet: '去趟洗手间。',
}

export const awayCap = (workers: number): number => Math.max(1, Math.floor(workers / 4))

export function pickErrand(roll: number, o: { neighbour: boolean; away: number; cap: number }): Errand {
  if (roll < 0.35 || o.away >= o.cap) return 'coffee'
  if (roll < 0.6) return 'stroll'
  if (roll < 0.85) return o.neighbour ? 'visit' : 'stroll'
  return 'toilet'
}

export function errandSeconds(e: Errand, roll: number): number {
  const [lo, hi] = { coffee: [30, 55], stroll: [14, 24], visit: [25, 40], toilet: [20, 35] }[e]
  return lo + (hi - lo) * roll
}

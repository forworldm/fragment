import { DAY_SECONDS } from '../config/constants.ts'
import type { BlingNode } from '../types/api.ts'
import { onlineState, uptimeMs } from './node.ts'

export interface RuntimeProgress {
  level: number
  label: string
  progress: number
  nextDays: number
}

/** Runtime is since this system boot, not measured availability or a saved score. */
export function runtimeProgress(seconds: number): RuntimeProgress | null {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > Number.MAX_SAFE_INTEGER) return null
  const level = Math.floor(seconds / DAY_SECONDS)
  return {
    level,
    label: String(level).padStart(2, '0'),
    progress: (seconds % DAY_SECONDS) / DAY_SECONDS * 100,
    nextDays: level + 1,
  }
}

export const RUNTIME_MILESTONES = [
  { id: 'battery', label: '≥ 24H', seconds: 24 * 60 * 60 },
  { id: 'shield', label: '≥ 72H', seconds: 72 * 60 * 60 },
  { id: 'tower', label: '≥ 7D', seconds: 7 * 24 * 60 * 60 },
] as const

export type RuntimeMilestoneId = (typeof RUNTIME_MILESTONES)[number]['id']

export interface RuntimeMilestoneCount {
  id: RuntimeMilestoneId
  label: string
  seconds: number
  count: number
}

export function countRuntimeMilestones(
  nodes: readonly BlingNode[],
  discovery: ReadonlyMap<string, boolean>,
  updated: number,
): RuntimeMilestoneCount[] {
  const onlineSeconds: number[] = []
  for (const node of nodes) {
    if (!onlineState(node, discovery.get(node.id)).online) continue
    const ms = uptimeMs(node, updated)
    if (ms === null) continue
    const sec = ms / 1000
    if (runtimeProgress(sec) !== null) onlineSeconds.push(sec)
  }
  return RUNTIME_MILESTONES.map(milestone => ({
    ...milestone,
    count: onlineSeconds.filter(sec => sec >= milestone.seconds).length,
  }))
}

import type { Server } from '../../contract/bling'
import { nameOf, watch } from '../../domain/signal'
import { moodOf, thresholds } from '../../theatre/behavior'

export const FIRST_ROUND = 15000,
  ROUND_EVERY = 240000
export interface Stop {
  id: string
  line: string
}
export function patrolStops(nodes: Server[], now: number) {
  const plan = watch(nodes, thresholds, now)
    .filter((c) => c.kind !== 'expiry' || (c.value >= 0 && c.value <= 7))
    .map(({ node, kind, value }) => {
      const line = {
        offline: '掉线了，我记下了。',
        cpu: `CPU ${Math.round(value)}%，我盯着。`,
        ram: `内存 ${Math.round(value)}%，我记下了。`,
        disk: `磁盘 ${Math.round(value)}%，该清理了。`,
        expiry: value < 0 ? '到期了，记得检查。' : `还有 ${value} 天到期，记得续费。`,
      }
      return { id: node.id, line: `${nameOf(node)} ${line[kind]}` }
    })
  for (const n of nodes)
    if (moodOf(n.id, now) === 'busy' && !plan.some((s) => s.id === n.id))
      plan.push({ id: n.id, line: `${nameOf(n)} 有点吃紧，加油。` })
  return plan.slice(0, 4)
}

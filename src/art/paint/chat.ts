export type ChatRole = 'guest' | 'host'

export interface ChatLine {
  by: ChatRole
  text: string
}

export const LINE_MS = 2600

export type HostState = 'idle' | 'work' | 'busy' | 'away' | 'asleep'

export interface ChatFacts {
  host: HostState
  name: string
  cpu: number
  days: number
}

export function chatScript(f: ChatFacts, roll: number): ChatLine[] {
  const g = (text: string): ChatLine => ({ by: 'guest', text }),
    h = (text: string): ChatLine => ({ by: 'host', text })
  if (f.host === 'away') return [g(`${f.name}不在啊……`)]
  if (f.host === 'asleep') return [g('睡着了？嘘……')]
  if (f.host === 'busy') return [h('别闹，正忙着呢！'), g('好好好，我撤。')]
  const topics: ChatLine[][] =
    f.host === 'work'
      ? [
          [g(`${f.name}，忙着呢？`), h('在跑任务，晚点聊。')],
          [g('要帮忙吗？'), h('不用，马上就好。'), g('那我不打扰啦。')],
          [g('中午吃啥？'), h('等我跑完这批。')],
        ]
      : [
          [g('今天好清闲啊。'), h('嘘，别让领导听见。')],
          [g(`你那台 CPU 才 ${Math.round(f.cpu)}%？`), h('低功耗运行中～')],
          [g('下午茶喝什么？'), h('老规矩，美式。'), g('我请！')],
          ...(f.days >= 30 ? [[g(`你这台跑了 ${Math.floor(f.days)} 天了吧？`), h('稳得很。')]] : []),
        ]
  return topics[Math.min(topics.length - 1, Math.floor(roll * topics.length))]
}

export const INTERRUPTED: readonly ChatLine[] = [
  { by: 'host', text: '来活了，回头聊！' },
  { by: 'guest', text: '那我先撤～' },
]

export const chatMs = (lines: readonly ChatLine[]): number => lines.length * LINE_MS

export function chatAt(lines: readonly ChatLine[], elapsed: number): { index: number; line: ChatLine } | null {
  if (elapsed < 0) return null
  const index = Math.floor(elapsed / LINE_MS)
  return index < lines.length ? { index, line: lines[index] } : null
}

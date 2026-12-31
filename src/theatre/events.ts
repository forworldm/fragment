import { type Server } from '../contract/bling'
import { nameOf, stats } from '../domain/signal'
import { invoice, quota } from '../domain/billing'
import { put, saved } from '../platform/storage'
import { trackOf, moodOf, prune } from './behavior'
import type { MomentKind } from './script'
import { assign, characterOf } from './cast'

export interface EventLine {
  nodeId: string
  kind: MomentKind
  at: number
  text: string
  initial: boolean
}
type Found = Partial<Record<MomentKind, { count: number; first: number }>>
const storeKey = 'duty-moments'
export const found: Found = saved(storeKey, {})
export const log: EventLine[] = []
const recipients = new Set<(e: EventLine) => void>()
/** Signed out: names and moods of the previous visit must not stay on the board. */
export function forget() {
  log.length = 0
  prune(new Set())
}
export function listen(listener: (e: EventLine) => void) {
  recipients.add(listener)
  return () => {
    recipients.delete(listener)
  }
}
export function observe(nodes: Server[], now = Date.now()) {
  assign(nodes)
  prune(new Set(nodes.map((n) => n.id)))
  for (const n of nodes) {
    const t = trackOf(n.id),
      first = !t.started,
      before = t.online,
      boot = t.boot,
      was = t.mood
    const who = characterOf(n.id).name,
      name = nameOf(n)
    function emit(kind: MomentKind, text: string, initial = first) {
      if (now - (t.events.get(kind) ?? -Infinity) < 300000) return
      t.events.set(kind, now)
      const item = { nodeId: n.id, kind, at: now, text, initial }
      log.unshift(item)
      if (log.length > 60) log.pop()
      const prev = found[kind]
      found[kind] = { first: prev?.first ?? now, count: (prev?.count ?? 0) + 1 }
      put(storeKey, JSON.stringify(found))
      recipients.forEach((fn) => fn(item))
    }
    const once = (kind: MomentKind, message: string) => {
      if (!t.announced.has(kind)) {
        t.announced.add(kind)
        emit(kind, message, true)
      }
    }
    t.observe(n, now)
    const mood = (t.mood = moodOf(n.id, now))
    if (t.online === false && before !== false)
      emit('offline', `${name} ${first ? '离线中' : '掉线了'}，${who}趴在桌上睡着了。`)
    if (t.online !== true) continue
    if (boot != null && t.boot != null && t.boot !== boot)
      emit('reboot', `${name} ${before === false ? '重启后回来了' : '刚刚重启'}，运行时长从头算起。`)
    else if (before === false) emit('recover', `${name} 恢复在线，${who}揉揉眼睛回到工位。`)
    if (['alert', 'call'].includes(mood) && !['alert', 'call'].includes(was))
      emit('spike', `${name} CPU ${first ? '正处在' : '冲到'} ${Math.round(t.cpu!)}%，${who}开始冒汗。`)
    if (mood === 'call' && was !== 'call') emit('call', `${name} 持续高负载，领导打来电话。`)
    if (mood === 'idle' && was !== 'idle') emit('idle', `${name} 空闲超过 10 分钟，${who}溜去摸鱼了。`)
    if (t.uptime != null && t.uptime >= 8640000)
      once('century', `${name} 已连续运行 ${Math.floor(t.uptime / 86400)} 天，入职满一百天！`)
    const { ratio } = quota(n),
      { left } = invoice(n, now)
    if (ratio != null && ratio >= 90) once('traffic', `${name} 流量已用 ${Math.round(ratio)}%，要省着点。`)
    if (left != null && left >= 0 && left <= 7) once('expiry', `${name} 还有 ${left} 天到期，该交房租了。`)
    const loss = Math.max(...n.status.ping_probes.map((p) => stats(p).loss ?? -1))
    if (loss >= 5 && !t.loss) emit('loss', `${name} 拨测丢包 ${loss.toFixed(1)}%，${who}拍了拍路由器。`)
    t.loss = loss >= 5
  }
}

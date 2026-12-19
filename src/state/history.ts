import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { query, type RequestKey, type Server } from '../contract/bling'
import { trackOf } from '../theatre/behavior'
import { Archive } from './archive'

const archive = new Archive()
export function useArchiveLife() {
  useEffect(() => {
    const visible = () => archive.setVisible(!document.hidden)
    visible()
    const timer = window.setInterval(archive.tick, 5000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
      archive.setVisible(false)
    }
  }, [])
  return (ids: Set<string>) => archive.limitTo(ids)
}
export function useHistory(queries: RequestKey[]) {
  const signature = JSON.stringify(queries)
  const stable = useMemo<RequestKey[]>(() => JSON.parse(signature), [signature])
  useEffect(() => archive.acquire(stable), [stable])
  const version = useSyncExternalStore(archive.subscribe, archive.snapshot)
  return { read: archive.read, refresh: () => archive.refresh(stable), version }
}
const applied = new WeakSet<object>()
export function useShifts(nodes: Server[]) {
  const { read, version } = useHistory(nodes.map((n) => query(n.id, 'resources', 1)))
  useEffect(() => {
    const now = Date.now()
    for (const n of nodes) {
      const packet = read(query(n.id, 'resources', 1)).value
      if (!packet || applied.has(packet)) continue
      applied.add(packet)
      trackOf(n.id).seed(packet.data.points, now)
    }
  }, [version, nodes, read])
}

/** Persists recovery records (never tokens, TOTPs, passwords, output, titles or cursors). */
import { HINT_LIMITS, HINT_STORAGE_KEY, HINT_VERSION, normalizeHint } from '../contract/hints'
import type { HintInput, SshHint } from '../contract/terminal'

export interface HintStore {
  list(nodeId?: string): SshHint[]
  save(input: HintInput): void
  remove(sessionId: string): void
}

export interface HintStoreOptions {
  apiBase: string
  getStorage?: () => Pick<Storage, 'getItem' | 'setItem'>
  now?: () => number
}

export function createHintStore({
  apiBase,
  getStorage = () => globalThis.localStorage,
  now = () => Date.now(),
}: HintStoreOptions): HintStore {
  let saved: SshHint[] = []
  // Only changes this page has not written yet; null marks a deletion.
  const pending = new Map<string, SshHint | null>()

  const isFresh = ({ savedAt }: SshHint, time: number) =>
    savedAt <= time + 60_000 && time - savedAt < HINT_LIMITS.ttlMs

  function read(): Pick<Storage, 'getItem' | 'setItem'> | null {
    let store: Pick<Storage, 'getItem' | 'setItem'>
    let raw: string | null
    try {
      store = getStorage()
      raw = store.getItem(HINT_STORAGE_KEY)
    } catch {
      return null // keep the last snapshot and do not write blindly
    }
    try {
      const parsed: unknown = JSON.parse(raw ?? '[]')
      saved = Array.isArray(parsed)
        ? parsed
            .slice(0, HINT_LIMITS.total)
            .map(normalizeHint)
            .filter((item) => item !== null)
        : []
    } catch {
      saved = []
    }
    return store
  }

  function mine(time: number): SshHint[] {
    const changes = [...pending.values()].reverse()
    const rest = saved.filter((item) => !pending.has(item.sessionId))
    const counts = new Map<string, number>()
    return [...changes, ...rest]
      .filter((item): item is SshHint => {
        if (!item || item.apiBase !== apiBase || !isFresh(item, time)) return false
        const count = (counts.get(item.nodeId) ?? 0) + 1
        counts.set(item.nodeId, count)
        return count <= HINT_LIMITS.perNode
      })
      .slice(0, HINT_LIMITS.total)
  }

  function write(sessionId: string, entry: SshHint | null): void {
    const store = read()
    pending.delete(sessionId)
    pending.set(sessionId, entry)
    const time = now()
    const items = mine(time)
    const others = saved.filter((item) => item.apiBase !== apiBase && isFresh(item, time))
    const merged = [...items, ...others].slice(0, HINT_LIMITS.total)
    try {
      if (store) {
        store.setItem(HINT_STORAGE_KEY, JSON.stringify(merged))
        saved = merged
        pending.clear()
        return
      }
    } catch {
      /* quota exceeded: retry with the next write */
    }
    const retained = new Set([...items, ...saved].map((item) => item.sessionId))
    for (const id of pending.keys()) if (!retained.has(id)) pending.delete(id)
  }

  return {
    list(nodeId) {
      read()
      return mine(now())
        .filter((item) => nodeId === undefined || item.nodeId === nodeId)
        .map((item) => ({ ...item }))
    },
    save({ nodeId, sessionId, name, seq, closed }) {
      const savedAt = now()
      const entry = normalizeHint({
        schemaVersion: HINT_VERSION,
        apiBase,
        nodeId,
        sessionId,
        savedAt,
        name,
        seq,
        closedAt: closed === true ? savedAt : undefined,
      })
      if (entry) write(sessionId, entry)
    },
    remove: (sessionId) => write(sessionId, null),
  }
}

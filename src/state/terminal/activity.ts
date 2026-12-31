import { SSH_ACTIVITY_MS, type Timers } from '../../contract/terminal'

/** Output presentation state belongs to tabs, never to borrowed DOM elements. */
export function createOutputActivity(timers: Timers, changed: () => void) {
  const tabs = new Map<string, { reading: boolean; unread: boolean; working: boolean; timer?: unknown }>()
  const stop = (id: string) => {
    const tab = tabs.get(id)
    if (!tab) return
    timers.clearTimeout(tab.timer)
    tab.timer = undefined
    tab.working = false
  }
  const reset = (id: string) => {
    stop(id)
    const tab = tabs.get(id)
    if (tab) tab.unread = false
  }
  return {
    add(id: string) {
      tabs.set(id, { reading: false, unread: false, working: false })
    },
    snapshot(id: string) {
      const tab = tabs.get(id)
      return { unread: tab?.unread ?? false, working: tab?.working ?? false }
    },
    reading(id: string, reading: boolean) {
      const tab = tabs.get(id)
      if (!tab) return
      tab.reading = reading
      if (reading && tab.unread) {
        tab.unread = false
        changed()
      }
    },
    output(id: string) {
      const tab = tabs.get(id)
      if (!tab) return
      const notify = !tab.working || (!tab.reading && !tab.unread)
      tab.working = true
      if (!tab.reading) tab.unread = true
      timers.clearTimeout(tab.timer)
      tab.timer = timers.setTimeout(() => {
        tab.timer = undefined
        tab.working = false
        changed()
      }, SSH_ACTIVITY_MS)
      if (notify) changed()
    },
    stop,
    reset,
    remove(id: string) {
      reset(id)
      tabs.delete(id)
    },
  }
}

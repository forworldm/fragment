import { useSyncExternalStore } from 'react'
import { SSH_FONT_SIZES, type SshAction } from '../../contract/terminal'
import { base } from '../../io/http'
import { buildSshUrl } from '../../io/terminal/protocol'
import { createHintStore } from '../../platform/hints'
import { get, put } from '../../platform/storage'
import { createXtermTerminal } from '../../platform/xterm'
import { createSshSession } from './session'
import { createSshWorkspace, type SshWorkspace } from './workspace'

type Palette = Readonly<Record<string, string>>
let instance: SshWorkspace<HTMLElement> | null = null
let palette: Palette = {}
let version = 0
let recent = ''
let summon = 0
let requested = ''
let fontSize = 13
let keys = false
const opened = new Set<string>(),
  folded = new Map<string, boolean>(),
  refused = new Set<string>(),
  watchers = new Set<() => void>()
function changed() {
  version++
  watchers.forEach((fn) => fn())
}
/** Created on first use: importing this module touches neither the page nor storage. */
function workspace() {
  if (instance) return instance
  const savedSize = Number(get('tty-font'))
  fontSize = SSH_FONT_SIZES.includes(savedSize) ? savedSize : 13
  instance = createSshWorkspace<HTMLElement>({
    hints: createHintStore({ apiBase: new URL(base, location.href).href }),
    createTerminal: (events) => createXtermTerminal(events, { theme: palette, fontSize }),
    createSession: ({ nodeId, ...options }) =>
      createSshSession({ ...options, url: buildSshUrl(nodeId, location.href) }),
  })
  instance.subscribe(changed)
  return instance
}
/** Tabs outlive routes: a page only borrows the screen of the terminal it shows. */
export const desk = {
  workspace,
  watch(fn: () => void) {
    watchers.add(fn)
    return () => {
      watchers.delete(fn)
    }
  },
  view(nodeId: string) {
    const all = workspace(),
      tabs = all.tabs(nodeId),
      hints = all.hints(nodeId),
      full = all.size >= all.maxTabs
    return {
      tabs,
      fontSize,
      keys,
      summon: requested === nodeId ? summon : 0,
      hints,
      others: all.tabs().filter((tab) => tab.nodeId !== nodeId),
      activeId: all.activeId(nodeId),
      visible: opened.has(nodeId) || tabs.length > 0 || hints.length > 0,
      // Recovery records alone stay folded, so they never push the readings down.
      folded: folded.get(nodeId) ?? (!opened.has(nodeId) && !tabs.length),
      limit: full && refused.has(nodeId) ? all.maxTabs : 0,
    }
  },
  /** What the top bar and the home scene show about terminals elsewhere. */
  summary(nodeId?: string) {
    const tabs = instance?.tabs(nodeId) ?? []
    return {
      count: tabs.length,
      live: tabs.filter((tab) => tab.phase === 'ready').length,
      retrying: tabs.some((tab) => tab.phase === 'retry_wait'),
      unread: tabs.filter((tab) => tab.unread).length,
      nodeId:
        tabs.find((tab) => tab.unread)?.nodeId ??
        tabs.find((tab) => tab.nodeId === recent)?.nodeId ??
        tabs.at(-1)?.nodeId ??
        '',
    }
  },
  open(nodeId: string, newTab = false) {
    this.reveal(nodeId, workspace().open(nodeId, { newTab }) !== null)
  },
  reveal(nodeId: string, accepted: boolean) {
    opened.add(nodeId)
    folded.set(nodeId, false)
    if (accepted) refused.delete(nodeId)
    else refused.add(nodeId)
    recent = nodeId
    changed()
  },
  setTheme(next: Palette) {
    palette = next
    instance?.setTheme(next)
  },
  /** Focus the target node's first unread tab (if any) and keep navigation intent until mounted. */
  returnTo(nodeId: string) {
    const all = workspace(),
      tab = all.tabs(nodeId).find((item) => item.unread)
    requested = recent = nodeId
    summon++
    opened.add(nodeId)
    folded.set(nodeId, false)
    if (tab) all.select(tab.id)
    else changed()
  },
  consumeReveal(nodeId: string) {
    if (requested !== nodeId) return false
    requested = ''
    return true
  },
  toggleKeys() {
    keys = !keys
    changed()
  },
  zoom(step: number) {
    const index = Math.max(0, Math.min(SSH_FONT_SIZES.length - 1, SSH_FONT_SIZES.indexOf(fontSize) + step))
    fontSize = SSH_FONT_SIZES[index]
    put('tty-font', String(fontSize))
    instance?.setFontSize(fontSize)
    changed()
  },
  act(nodeId: string, action: SshAction) {
    const all = workspace()
    switch (action.type) {
      case 'new-tab':
        return this.open(nodeId, true)
      case 'collapse':
        folded.set(nodeId, action.value)
        return changed()
      case 'restore':
        return this.reveal(nodeId, all.restore(action.sessionId) !== null)
      case 'dismiss':
        return all.dismissHint(action.sessionId)
      case 'rename':
        return all.rename(action.id, action.name)
      case 'input':
        return all.send(action.id, action.text)
      case 'reading':
        return all.setReading(action.id, action.value)
      case 'form':
        return all.showForm(action.id, action.mode)
      case 'submit':
        return all.submit(action.id, action.code)
      default:
        return all[action.type](action.id)
    }
  },
}
export function useDesk() {
  useSyncExternalStore(desk.watch, () => version)
  return desk
}

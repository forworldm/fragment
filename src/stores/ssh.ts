import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import { SSH_TERMINAL_THEME_LIGHT } from '../config/terminalTheme.ts'
import { apiRootOf } from '../config/apiRoot.ts'
import { createSshSession } from '../controllers/sshSession.ts'
import { createSshWorkspace, type SshWorkspace } from '../controllers/sshWorkspace.ts'
import { createXtermTerminal } from '../platform/xterm.ts'
import { createHintStore } from '../services/ssh/hintStore.ts'
import { buildSshUrl } from '../services/ssh/protocol.ts'
import { useConfigStore } from './config.ts'

export const useSshStore = defineStore('ssh', () => {
  const config = useConfigStore()
  const apiRoot = () => apiRootOf(config.apiBase)
  /** Bumped on every workspace change; getters read it to stay reactive. */
  const revision = ref(0)
  const opened = reactive(new Set<string>())
  const collapsed = reactive(new Map<string, boolean>())
  let terminalTheme = SSH_TERMINAL_THEME_LIGHT
  let instance: SshWorkspace<HTMLElement> | null = null
  const retrying = computed(() => {
    void revision.value
    return instance?.tabs().some(tab => tab.phase === 'retry_wait') ?? false
  })

  /** Created on first use so importing the store never touches the DOM or storage. */
  function workspace(): SshWorkspace<HTMLElement> {
    if (instance) return instance
    instance = createSshWorkspace<HTMLElement>({
      hints: createHintStore({ apiBase: new URL(apiRoot(), window.location.href).href }),
      createTerminal: events => createXtermTerminal(events, { theme: terminalTheme }),
      createSession: ({ nodeId, ...options }) =>
        createSshSession({ ...options, url: buildSshUrl(nodeId, window.location.href, apiRoot()) }),
    })
    instance.subscribe(() => { revision.value += 1 })
    return instance
  }

  function view(nodeId: string) {
    void revision.value
    const ws = workspace()
    const tabs = ws.tabs(nodeId)
    const hints = ws.hints(nodeId)
    const others = ws.tabs().filter(tab => tab.nodeId !== nodeId)
    return {
      tabs,
      hints,
      others,
      activeId: ws.activeId(nodeId),
      visible: opened.has(nodeId) || tabs.length > 0 || hints.length > 0,
      // Recovery records alone start folded so they do not push the dashboard down.
      collapsed: collapsed.get(nodeId) ?? (!opened.has(nodeId) && tabs.length === 0),
      full: ws.size >= ws.maxTabs,
      maxTabs: ws.maxTabs,
    }
  }

  function reveal(nodeId: string): void {
    opened.add(nodeId)
    collapsed.set(nodeId, false)
  }

  function open(nodeId: string, options?: { newTab?: boolean }): boolean {
    reveal(nodeId)
    return workspace().open(nodeId, options) !== null
  }

  function restore(nodeId: string, sessionId: string): boolean {
    reveal(nodeId)
    return workspace().restore(sessionId) !== null
  }

  return {
    view,
    open,
    restore,
    workspace,
    retrying,
    setTheme(theme: Readonly<Record<string, string>>) {
      terminalTheme = theme
      instance?.setTheme(theme)
    },
    setCollapsed: (nodeId: string, value: boolean) => { collapsed.set(nodeId, value) },
  }
})

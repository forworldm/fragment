/**
 * Multi-tab workspace: tabs, per-node selection, verification-form state and recovery records.
 * Terminals and sessions come from injected factories; there is no DOM access here.
 */
import {
  SSH_MAX_TABS,
  SSH_MAX_TOTP_BYTES,
  type PaneForm,
  type SshHint,
  type SshTabView,
  type TerminalAdapter,
  type TerminalEvents,
  type TerminalSurface,
  type Timers,
} from '../../contract/terminal'
import { normalizeTabName, sanitizeTitle } from '../../contract/hints'
import { emptyPaneForm, syncPaneForm } from '../../domain/terminal/form'
import type { HintStore } from '../../platform/hints'
import { utf8Length } from '../../io/terminal/protocol'
import type { SessionOptions, SshSession } from './session'
import { SYSTEM_TIMERS } from '../../io/terminal/connection'
import { createOutputActivity } from './activity'

export interface WorkspaceOptions<E> {
  createTerminal: (events: TerminalEvents) => TerminalAdapter<E>
  createSession: (options: Omit<SessionOptions, 'url'> & { nodeId: string }) => SshSession
  hints: HintStore
  maxTabs?: number
  timers?: Timers
}

interface Tab<E> {
  id: string
  nodeId: string
  seq: number
  name: string
  title: string
  savedSessionId: string
  terminal: TerminalAdapter<E>
  session: SshSession
  form: PaneForm
  loadFailed: boolean
}

const ACTIVE_PHASES = new Set(['connecting', 'draining', 'replaying', 'ready', 'retry_wait'])

export function createSshWorkspace<E>({
  createTerminal,
  createSession,
  hints,
  maxTabs = SSH_MAX_TABS,
  timers = SYSTEM_TIMERS,
}: WorkspaceOptions<E>) {
  const tabs = new Map<string, Tab<E>>()
  const selected = new Map<string, string>()
  const listeners = new Set<() => void>()
  let sequence = 0
  let nextId = 0

  const emit = () => listeners.forEach((listener) => listener())
  const activity = createOutputActivity(timers, emit)
  const encoder = new TextEncoder()
  const all = (nodeId?: string) =>
    [...tabs.values()].filter((tab) => nodeId === undefined || tab.nodeId === nodeId)
  const activeTab = (nodeId: string) => tabs.get(selected.get(nodeId) ?? '') ?? all(nodeId)[0] ?? null

  /** Ordinals held by recovery records stay reserved so names are not reused after a reload. */
  function nextSequence(nodeId: string): number {
    const used = new Set([...all(nodeId), ...hints.list(nodeId)].map((item) => item.seq))
    sequence++
    while (used.has(sequence)) sequence++
    return sequence
  }

  function saveHint(tab: Tab<E>, closed = false): void {
    const { nodeId, savedSessionId: sessionId, name, seq } = tab
    if (sessionId) hints.save({ nodeId, sessionId, name, seq, closed })
  }

  /** Records are refreshed while ready and removed only once the remote confirms the end. */
  function track(tab: Tab<E>): void {
    const state = tab.session.snapshot()
    const { sessionId, phase } = state
    // Losing the transport stops activity without discarding output still waiting to be read.
    if (phase !== 'ready' && phase !== 'replaying') activity.stop(tab.id)
    const changed = sessionId !== tab.savedSessionId
    if (changed && tab.savedSessionId) {
      if (sessionId) {
        // a new terminal replaced a session that may still be alive remotely
        saveHint(tab, true)
        tab.seq = nextSequence(tab.nodeId)
      } else if (phase === 'ended') hints.remove(tab.savedSessionId)
      tab.name = ''
    }
    tab.savedSessionId = sessionId
    if (changed || phase === 'ready') saveHint(tab)
    tab.form = syncPaneForm(tab.form, state)
    emit()
  }

  function load(tab: Tab<E>): void {
    tab.loadFailed = false
    emit()
    tab.terminal.load().then(
      () => {
        if (tabs.has(tab.id)) emit()
      },
      (err) => {
        console.error(err)
        tab.loadFailed = true
        if (tabs.has(tab.id)) emit()
      },
    )
  }

  function createTab(nodeId: string, hint: Partial<SshHint> = {}): Tab<E> | null {
    if (tabs.size >= maxTabs) return null
    const id = `t${++nextId}`
    const seq = hint.seq && !all(nodeId).some((tab) => tab.seq === hint.seq) ? hint.seq : nextSequence(nodeId)
    const sessionId = hint.sessionId ?? ''
    const tab = {
      id,
      nodeId,
      seq,
      name: hint.name ?? '',
      title: '',
      savedSessionId: sessionId,
      loadFailed: false,
    } as Tab<E>
    tab.terminal = createTerminal({
      onInput: (bytes) => tab.session.sendInput(bytes),
      onTitle: (title) => {
        tab.title = sanitizeTitle(title)
        emit()
      },
    })
    tab.session = createSession({
      nodeId,
      terminal: tab.terminal,
      sessionId,
      onOutput: () => activity.output(id),
      onViewReset: () => activity.reset(id),
      onChange: () => {
        if (tabs.has(id)) track(tab)
      },
    })
    tab.form = syncPaneForm(emptyPaneForm(), tab.session.snapshot())
    tabs.set(id, tab)
    activity.add(id)
    selected.set(nodeId, id)
    load(tab)
    return tab
  }

  function close(id: string): void {
    const tab = tabs.get(id)
    if (!tab) return
    saveHint(tab, true) // closing never terminates the remote terminal
    tabs.delete(id)
    activity.remove(id)
    if (selected.get(tab.nodeId) === id) selected.delete(tab.nodeId)
    tab.session.dispose()
    tab.terminal.dispose()
    emit()
  }

  const unboundHints = (nodeId?: string) => {
    const bound = new Set([...tabs.values()].map((tab) => tab.savedSessionId))
    return hints.list(nodeId).filter((hint) => !bound.has(hint.sessionId))
  }

  return {
    maxTabs,
    get size() {
      return tabs.size
    },
    tabs(nodeId?: string): SshTabView[] {
      return all(nodeId).map((tab) => ({
        ...tab.session.snapshot(),
        ...activity.snapshot(tab.id),
        id: tab.id,
        nodeId: tab.nodeId,
        seq: tab.seq,
        name: tab.name,
        title: tab.title,
        form: { ...tab.form },
        loading: !tab.terminal.isReady && !tab.loadFailed,
        loadFailed: tab.loadFailed,
      }))
    },
    activeId: (nodeId: string) => activeTab(nodeId)?.id ?? null,
    surface: (id: string): TerminalSurface<E> | null => {
      const terminal = tabs.get(id)?.terminal
      return terminal ? { element: terminal.element, focus: () => terminal.focus() } : null
    },
    hints: unboundHints,
    setReading: (id: string, value: boolean) => activity.reading(id, value),
    send(id: string, text: string) {
      const tab = tabs.get(id)
      if (tab?.session.snapshot().phase === 'ready') tab.session.sendInput(encoder.encode(text))
    },
    /** Focus the node's existing tab, or create one awaiting verification (no connection yet). */
    open(nodeId: string, { newTab = false } = {}): string | null {
      const tab = (newTab ? null : activeTab(nodeId)) ?? createTab(nodeId)
      if (!tab) return null
      selected.set(nodeId, tab.id)
      emit()
      return tab.id
    },
    restore(sessionId: string): string | null {
      const hint = unboundHints().find((item) => item.sessionId === sessionId)
      return hint ? (createTab(hint.nodeId, hint)?.id ?? null) : null
    },
    dismissHint(sessionId: string) {
      hints.remove(sessionId)
      emit()
    },
    select(id: string) {
      const tab = tabs.get(id)
      if (!tab) return
      selected.set(tab.nodeId, id)
      emit()
    },
    rename(id: string, value: string) {
      const tab = tabs.get(id)
      const name = normalizeTabName(value)
      if (!tab || tab.name === name) return
      tab.name = name
      saveHint(tab)
      emit()
    },
    close,
    showForm(id: string, authMode: PaneForm['authMode']) {
      const tab = tabs.get(id)
      if (!tab) return
      tab.form = { ...tab.form, authMode, error: '' }
      emit()
    },
    submit(id: string, code: string) {
      const tab = tabs.get(id)
      if (!tab || !tab.terminal.isReady || tab.form.pending) return
      if (!code || utf8Length(code) > SSH_MAX_TOTP_BYTES) {
        tab.form = { ...tab.form, error: 'bad_totp_format' }
        return emit()
      }
      const attach = Boolean(tab.session.snapshot().sessionId) && tab.form.authMode !== 'new'
      tab.form = { ...tab.form, authMode: attach ? 'attach' : 'new', pending: true, error: '' }
      if (attach) void tab.session.attachWithTotp(code)
      else void tab.session.connectNew(code)
      track(tab)
    },
    retry(id: string) {
      const tab = tabs.get(id)
      if (!tab) return
      tab.form = { ...tab.form, pending: false, authMode: '' }
      void tab.session.retry()
      emit()
    },
    disconnect(id: string) {
      const tab = tabs.get(id)
      if (!tab) return
      tab.form = { ...tab.form, pending: false, authMode: '' }
      tab.session.disconnect()
    },
    terminate: (id: string) => {
      tabs.get(id)?.session.terminate()
    },
    reload(id: string) {
      const tab = tabs.get(id)
      if (tab) load(tab)
    },
    /** Measure a visible terminal and tell the remote. */
    fit(id: string) {
      const tab = tabs.get(id)
      const size = tab?.terminal.fit()
      if (tab && size) tab.session.resize(size.cols, size.rows)
    },
    hasActive: () => all().some((tab) => ACTIVE_PHASES.has(tab.session.snapshot().phase)),
    disconnectAll(options?: { clearToken?: boolean; reason?: string }) {
      tabs.forEach((tab) => tab.session.disconnect(options))
    },
    saveClosedHints() {
      tabs.forEach((tab) => saveHint(tab, true))
    },
    wake() {
      tabs.forEach((tab) => tab.session.wake())
    },
    /** Keep tokens and screens while website authentication is renewed. */
    pauseRecovery() {
      tabs.forEach((tab) => tab.session.pause())
    },
    /** After a sign-in, continue attaching sessions whose recovery stalled (e.g. expired cookie). */
    resumeAfterLogin() {
      tabs.forEach((tab) => tab.session.resume())
    },
    setTheme(theme: Readonly<Record<string, string>>) {
      tabs.forEach((tab) => tab.terminal.setTheme?.(theme))
    },
    setFontSize(size: number) {
      tabs.forEach((tab) => tab.terminal.setFontSize?.(size))
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      listeners.clear()
      for (const id of [...tabs.keys()]) close(id)
    },
  }
}

export type SshWorkspace<E> = ReturnType<typeof createSshWorkspace<E>>

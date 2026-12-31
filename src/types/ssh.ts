export interface Timers {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

export type OpenError =
  | 'unavailable' | 'unsupported_version' | 'unsupported_mode' | 'invalid_request'
  | 'auth_failed' | 'locked' | 'limit_reached' | 'unknown'
export type OpenMode = 'new' | 'token' | 'totp'

export type SessionPhase =
  | 'auth' | 'connecting' | 'draining' | 'replaying' | 'ready'
  | 'retry_wait' | 'disconnected' | 'failed' | 'ended'

export interface ReadyInfo {
  reattached: boolean
  caps: number
  initialWindow: number
  sessionId: string
  resumeToken: string
  replayOffset: bigint
  replaySize: bigint
}

export interface ConnectionEnd {
  kind: 'transport' | 'timeout' | 'protocol' | 'open_error' | 'app_close' | 'local'
  appReason: number | null
  openError: OpenError | null
  wasReady: boolean
  code?: number
}

export interface TerminalSize { cols: number, rows: number }

export interface SessionSnapshot {
  phase: SessionPhase
  error: string
  notice: '' | 'truncated' | 'input_overflow'
  endReason: string
  sessionId: string
  reattached: boolean
  canResume: boolean
  attempt: number
}

/** Only the terminal capabilities required by a session (no view or lifecycle access). */
export interface TerminalPort {
  readonly isReady: boolean
  write(bytes: Uint8Array, consumed: () => void): void
  flush(signal?: AbortSignal): Promise<boolean>
  replaceView(): void
  size(): TerminalSize
  setInputEnabled(enabled: boolean): void
}

/** The mountable surface exposed to presentation components. */
export interface TerminalSurface<E = unknown> {
  readonly element: E
  focus(): void
}

/** Full adapter owned by the workspace; never passed to presentation components. */
export interface TerminalAdapter<E = unknown> extends TerminalPort, TerminalSurface<E> {
  load(): Promise<void>
  fit(): TerminalSize | null
  setTheme?(theme: Readonly<Record<string, string>>): void
  dispose(): void
}

export interface TerminalEvents {
  onInput(bytes: Uint8Array): void
  onTitle(title: string): void
}

export interface SshHint {
  schemaVersion: number
  apiBase: string
  nodeId: string
  sessionId: string
  savedAt: number
  name?: string
  seq?: number
  closedAt?: number
}

export interface HintInput {
  nodeId: string
  sessionId: string
  name?: string
  seq?: number
  closed?: boolean
}

/** UI state of one tab's verification form; outlives route changes. */
export interface PaneForm {
  /** Form explicitly opened by the user while not in the `auth` phase. */
  authMode: '' | 'attach' | 'new'
  /** A submitted form is waiting for its connection result. */
  pending: boolean
  error: string
  lastPhase: SessionPhase | ''
}

export interface SshTabView extends SessionSnapshot {
  id: string
  nodeId: string
  seq: number
  name: string
  title: string
  form: PaneForm
  loading: boolean
  loadFailed: boolean
}

/** Every user intent the presentational terminal panel can raise. */
export type SshAction =
  | { type: 'new-tab' }
  | { type: 'collapse', value: boolean }
  | { type: 'select' | 'close' | 'retry' | 'disconnect' | 'terminate' | 'reload' | 'fit', id: string }
  | { type: 'rename', id: string, name: string }
  | { type: 'form', id: string, mode: PaneForm['authMode'] }
  | { type: 'submit', id: string, code: string }
  | { type: 'restore' | 'dismiss', sessionId: string }

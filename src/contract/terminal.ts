/** WebSSH v2 protocol constants and client-side limits. */

export const SSH_VERSION = 2
/** 0x1 resume | 0x2 ext_tlv. The multiplex bit (0x4) must never be sent. */
export const SSH_CAPS = 3
export const SSH_DEFAULT_WINDOW = 262_144
export const SSH_MAX_WINDOW = 16_777_216
export const SSH_MAX_DATA = 65_536
export const SSH_MAX_EXT = 4_096
export const SSH_MAX_FRAME = 69_640
export const SSH_MAX_OPEN_BYTES = 8_192
export const SSH_MAX_TOTP_BYTES = 16

export const FRAME = { DATA: 1, RESIZE: 2, CLOSE: 3, READY: 4, CREDIT: 5, PING: 6, PONG: 7 } as const

export const CLOSE_REASON = {
  transportError: 0,
  userTerminate: 1,
  startFailed: 2,
  shellExit: 3,
  protocolError: 4,
} as const

export const OPEN_ERRORS = [
  'unavailable',
  'unsupported_version',
  'unsupported_mode',
  'invalid_request',
  'auth_failed',
  'locked',
  'limit_reached',
] as const satisfies readonly OpenError[]

export const CONNECTION_LIMITS = {
  connectTimeoutMs: 10_000,
  readyTimeoutMs: 15_000,
  heartbeatMs: 15_000,
  idleTimeoutMs: 45_000,
  wakeGraceMs: 1_000,
  creditDelayMs: 50,
  pumpDelayMs: 50,
  maxQueuedInput: 1 << 20,
  maxBuffered: 1 << 20,
}

export const RETRY_LIMITS = {
  delaysMs: [500, 1_000, 2_000, 4_000, 8_000],
  maxRunAttempts: 8,
  maxRunMs: 120_000,
  windowMs: 120_000,
  maxWindowAttempts: 8,
}

/** A connection must stay interactive this long before the retry budget refills. */
export const SSH_STABLE_MS = 10_000
export const SSH_MAX_TABS = 8
export const SSH_CONFIRM_MS = 3_000
export const SSH_SCROLLBACK = 5_000
export const SSH_FLUSH_STALL_MS = 10_000
export const SSH_ACTIVITY_MS = 1_500
export const SSH_FONT_SIZES: readonly number[] = [11, 12, 13, 14, 16, 18]
export const SSH_DEFAULT_SIZE = { cols: 80, rows: 24 }

export interface Timers {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

export type OpenError =
  | 'unavailable'
  | 'unsupported_version'
  | 'unsupported_mode'
  | 'invalid_request'
  | 'auth_failed'
  | 'locked'
  | 'limit_reached'
  | 'unknown'
export type OpenMode = 'new' | 'token' | 'totp'

export type SessionPhase =
  | 'auth'
  | 'connecting'
  | 'draining'
  | 'replaying'
  | 'ready'
  | 'retry_wait'
  | 'disconnected'
  | 'failed'
  | 'ended'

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

export interface TerminalSize {
  cols: number
  rows: number
}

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
  setFontSize?(size: number): void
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
  unread: boolean
  working: boolean
}

/** Every user intent the presentational terminal panel can raise. */
export type SshAction =
  | { type: 'new-tab' }
  | { type: 'collapse'; value: boolean }
  | { type: 'select' | 'close' | 'retry' | 'disconnect' | 'terminate' | 'reload' | 'fit'; id: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'form'; id: string; mode: PaneForm['authMode'] }
  | { type: 'submit'; id: string; code: string }
  | { type: 'input'; id: string; text: string }
  | { type: 'reading'; id: string; value: boolean }
  | { type: 'restore' | 'dismiss'; sessionId: string }

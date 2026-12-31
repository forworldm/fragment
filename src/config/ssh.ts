/** WebSSH v2 protocol constants and client-side limits. */
import type { OpenError } from '../types/ssh.ts'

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
export const SSH_DEFAULT_SIZE = { cols: 80, rows: 24 }

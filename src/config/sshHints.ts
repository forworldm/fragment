/** Recovery-record schema: only session identity, user label, ordinal and timestamps are ever persisted. */
import type { SshHint } from '../types/ssh.ts'

export const HINT_STORAGE_KEY = 'bling-pixel-ssh-recovery'
export const HINT_VERSION = 1
export const HINT_LIMITS = { perNode: 8, total: 32, ttlMs: 24 * 3_600_000 }

const UNSAFE_TEXT = /[\p{Cc}\p{Bidi_Control}]/gu

/** Truncates by Unicode code point so surrogate pairs are never split. */
export function normalizeTabName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return Array.from(value.replace(UNSAFE_TEXT, '').trim()).slice(0, 32).join('').trimEnd()
}

/** Remote OSC titles are untrusted plain text; displayed only, never stored. */
export function sanitizeTitle(value: string): string {
  return value.slice(0, 2_048).replace(UNSAFE_TEXT, '').trim()
}

/** Copies allow-listed fields only, so secrets or stray data can never round-trip. */
export function normalizeHint(input: unknown): SshHint | null {
  if (!input || typeof input !== 'object') return null
  const item = input as Record<string, unknown>
  const { schemaVersion, apiBase, nodeId, sessionId, savedAt, seq, closedAt } = item
  if (
    schemaVersion !== HINT_VERSION
    || typeof apiBase !== 'string'
    || typeof nodeId !== 'string' || !nodeId
    || typeof sessionId !== 'string' || !/^[0-9a-f]{32}$/.test(sessionId)
    || !Number.isSafeInteger(savedAt)
  ) return null

  const hint: SshHint = { schemaVersion, apiBase, nodeId, sessionId, savedAt: savedAt as number }
  const name = normalizeTabName(item.name)
  if (name) hint.name = name
  if (Number.isSafeInteger(seq) && (seq as number) > 0) hint.seq = seq as number
  if (Number.isSafeInteger(closedAt) && (closedAt as number) > 0 && (closedAt as number) <= hint.savedAt) {
    hint.closedAt = closedAt as number
  }
  return hint
}

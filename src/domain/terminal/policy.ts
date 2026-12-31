/** Pure cross-connection policy: what to do when a connection ends, and when re-attaching is allowed. */
import { CLOSE_REASON, RETRY_LIMITS, type ConnectionEnd, type OpenMode } from '../../contract/terminal'

export interface RetryBudget {
  readonly attempts: number
  canAttempt(): boolean
  record(): void
  nextDelay(): number | null
  resetRun(): void
  /** Also forget the rolling window: earlier failures no longer say anything (new website session). */
  clear(): void
}

/** Limits both one automatic recovery run and a rolling window of all attach attempts. */
export function createRetryBudget(
  now: () => number = () => Date.now(),
  overrides: Partial<typeof RETRY_LIMITS> = {},
): RetryBudget {
  const limits = { ...RETRY_LIMITS, ...overrides }
  let attempts = 0
  let startedAt: number | null = null
  let history: number[] = []
  const recent = () => (history = history.filter((at) => now() - at < limits.windowMs))

  return {
    get attempts() {
      return attempts
    },
    canAttempt: () => recent().length < limits.maxWindowAttempts,
    record: () => {
      history.push(now())
    },
    nextDelay() {
      startedAt ??= now()
      const delay = limits.delaysMs[Math.min(attempts, limits.delaysMs.length - 1)] ?? 0
      if (
        attempts >= limits.maxRunAttempts ||
        now() - startedAt + delay > limits.maxRunMs ||
        recent().length >= limits.maxWindowAttempts
      )
        return null
      attempts += 1
      return delay
    },
    resetRun() {
      attempts = 0
      startedAt = null
    },
    clear() {
      attempts = 0
      startedAt = null
      history = []
    },
  }
}

export type Verdict =
  | { action: 'end'; reason: 'user_terminate' | 'shell_exit' }
  | { action: 'fail'; error: string }
  | { action: 'auth'; error: string; dropToken?: boolean }
  | { action: 'retry' }

export function classifyEnd(
  result: ConnectionEnd,
  context: { mode: OpenMode; hasToken: boolean; hasSession: boolean },
): Verdict {
  const { kind, appReason, openError, code, wasReady } = result
  const { mode, hasToken, hasSession } = context
  const fail = (error: string): Verdict => ({ action: 'fail', error })
  const prompt = (error: string): Verdict => ({ action: 'auth', error })

  if (kind === 'protocol' || appReason === CLOSE_REASON.protocolError) return fail('protocol_error')
  if (kind === 'local') return fail('local_error')
  // Policy closes stop conservatively instead of fighting another owner for the session.
  if (code === 1008 || code === 1002) {
    if (kind === 'transport') return fail('policy_closed')
  }

  // A failed "new" must never end, or silently re-attach to, the previous session.
  if (mode === 'new' && !wasReady) {
    const error = openError ?? (appReason === CLOSE_REASON.startFailed ? 'start_failed' : 'ws_failed')
    return hasSession ? fail(error) : prompt(error)
  }

  if (appReason === CLOSE_REASON.userTerminate) return { action: 'end', reason: 'user_terminate' }
  if (appReason === CLOSE_REASON.shellExit) return { action: 'end', reason: 'shell_exit' }
  if (appReason === CLOSE_REASON.startFailed) return fail('start_failed')

  if (kind === 'open_error') {
    const error = openError ?? 'unknown'
    if (mode !== 'token') return prompt(error)
    if (error === 'auth_failed') return { action: 'auth', error: 'token_invalid', dropToken: true }
    return error === 'unavailable' ? { action: 'retry' } : fail(error)
  }

  // A TOTP is never replayed automatically; only token-holding sessions recover by themselves.
  if (mode !== 'token' && !wasReady) return prompt('ws_failed')
  return hasToken ? { action: 'retry' } : prompt('ws_failed')
}

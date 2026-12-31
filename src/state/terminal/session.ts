/**
 * One logical terminal: credentials, consumed-output cursor, connection replacement and recovery.
 * `epoch` invalidates late events of replaced connections; `viewEpoch` invalidates write callbacks
 * of replaced terminal content.
 */
import {
  SSH_DEFAULT_WINDOW,
  SSH_STABLE_MS,
  type ConnectionEnd,
  type OpenMode,
  type ReadyInfo,
  type SessionPhase,
  type SessionSnapshot,
  type TerminalPort,
  type TerminalSize,
  type Timers,
} from '../../contract/terminal'
import { classifyEnd, createRetryBudget, type RetryBudget } from '../../domain/terminal/policy'
import {
  createConnection,
  SYSTEM_TIMERS,
  type Connection,
  type ConnectionOptions,
} from '../../io/terminal/connection'
import { advanceOffset, buildOpen } from '../../io/terminal/protocol'

export interface SessionOptions {
  url: string
  terminal: TerminalPort
  sessionId?: string
  connect?: (options: ConnectionOptions) => Connection
  timers?: Timers
  budget?: RetryBudget
  onChange?: () => void
  onOutput?: () => void
  onViewReset?: () => void
}

export interface SshSession {
  connectNew(totp: string): Promise<void>
  attachWithTotp(totp: string): Promise<void>
  retry(): Promise<void>
  wake(): void
  /** Pause automatic recovery for an expired website session, retaining its token. */
  pause(): void
  /** Continue a stalled recovery after the website session was renewed. */
  resume(): void
  disconnect(options?: { clearToken?: boolean; reason?: string }): void
  terminate(): boolean
  sendInput(bytes: Uint8Array): void
  resize(cols: number, rows: number): void
  snapshot(): SessionSnapshot
  dispose(): void
}

export function createSshSession({
  url,
  terminal,
  sessionId: restoredId = '',
  connect = createConnection,
  timers = SYSTEM_TIMERS,
  budget = createRetryBudget(timers.now),
  onChange = () => {},
  onOutput = () => {},
  onViewReset = () => {},
}: SessionOptions): SshSession {
  let phase: SessionPhase = 'auth'
  let error = ''
  let notice: SessionSnapshot['notice'] = ''
  let endReason = ''
  let sessionId = restoredId
  let resumeToken = ''
  let cursor = 0n
  let accepted = 0n
  let epoch = 0
  let viewEpoch = 0
  let link: Connection | null = null
  let drain: AbortController | null = null
  let retryTimer: unknown = null
  let stableTimer: unknown = null
  let reattached = false
  let disposed = false

  function notify(): void {
    if (disposed) return
    try {
      onChange()
    } catch (err) {
      console.error(err)
    } // a failing subscriber must not break the connection
  }

  function set(next: SessionPhase, nextError = ''): void {
    phase = next
    error = nextError
    notify()
  }

  /** Give up the current connection intent: revoke ownership first, then stop the transport. */
  function release(): void {
    epoch += 1
    timers.clearTimeout(retryTimer)
    timers.clearTimeout(stableTimer)
    retryTimer = stableTimer = null
    drain?.abort()
    drain = null
    const old = link
    link = null
    old?.stop()
    terminal.setInputEnabled(false)
  }

  function replaceView(offset: bigint): void {
    viewEpoch += 1
    cursor = accepted = offset
    terminal.replaceView()
    onViewReset()
  }

  /** The cursor only advances over contiguously consumed output. */
  function writeOutput(bytes: Uint8Array, consumed: () => void): void {
    const owner = epoch
    const view = viewEpoch
    const start = accepted
    const end = advanceOffset(start, bytes.byteLength)
    terminal.write(bytes, () => {
      if (disposed || view !== viewEpoch || start < cursor) return
      if (start !== cursor) {
        if (owner !== epoch) return
        release()
        return set('failed', 'local_error')
      }
      cursor = end
      consumed()
    })
    accepted = end
    if (bytes.byteLength) onOutput()
  }

  function forget(): void {
    sessionId = ''
    resumeToken = ''
  }

  async function attempt(mode: OpenMode, totp = ''): Promise<void> {
    release()
    const mine = epoch
    const current = () => mine === epoch
    notice = ''
    if (!terminal.isReady) return set('failed', 'local_error')
    if (mode !== 'new') {
      // Attaching needs the final cursor, so wait until this view consumed everything received.
      const controller = new AbortController()
      drain = controller
      set('draining')
      const drained = await terminal.flush(controller.signal)
      if (!current()) return
      drain = null
      if (!drained) return set('disconnected', 'drain_stalled')
      accepted = cursor
      if (!budget.canAttempt()) return set('disconnected', 'rate_limited')
    }

    const size = terminal.size()
    const common = { ...size, initialWindow: SSH_DEFAULT_WINDOW }
    let openText: string
    try {
      openText = buildOpen(
        mode === 'new'
          ? { ...common, mode, totp }
          : mode === 'token'
            ? { ...common, mode, sessionId, resumeToken, outputOffset: cursor }
            : { ...common, mode, sessionId, totp, outputOffset: cursor },
      )
    } catch {
      return set(mode === 'token' || (mode === 'new' && sessionId) ? 'failed' : 'auth', 'invalid_request')
    }

    link = connect({
      url,
      openText,
      initialWindow: SSH_DEFAULT_WINDOW,
      timers,
      handlers: {
        onReady: (info) => {
          if (current()) onReady(info, mode, size)
        },
        onData: (bytes, consumed) => {
          if (current()) writeOutput(bytes, consumed)
        },
        onInteractive: () => {
          if (current()) onInteractive()
        },
        onEnd: (result) => {
          if (current()) onEnd(result, mode)
        },
      },
    })
    openText = ''
    set('connecting')
    if (!current()) return
    if (mode !== 'new') budget.record()
    link?.start()
  }

  function onReady(info: ReadyInfo, mode: OpenMode, size: TerminalSize): void {
    const consistent =
      mode === 'new'
        ? !info.reattached && info.replayOffset === 0n && info.replaySize === 0n
        : info.reattached && info.sessionId === sessionId
    if (!consistent) {
      release()
      return set('failed', 'protocol_error')
    }
    sessionId = info.sessionId
    resumeToken = info.resumeToken // rotated after a TOTP attach
    reattached = info.reattached
    endReason = ''
    // The old screen is discarded only once a replacement session passed READY validation.
    if (mode === 'new') replaceView(0n)
    else if (info.replayOffset !== cursor) {
      replaceView(info.replayOffset)
      notice = 'truncated'
    }
    const latest = terminal.size()
    if (latest.cols !== size.cols || latest.rows !== size.rows) link?.resize(latest.cols, latest.rows)
    set('replaying')
  }

  function onInteractive(): void {
    terminal.setInputEnabled(true)
    stableTimer = timers.setTimeout(() => budget.resetRun(), SSH_STABLE_MS)
    set('ready')
  }

  function onEnd(result: ConnectionEnd, mode: OpenMode): void {
    link = null
    release()
    const verdict = classifyEnd(result, {
      mode,
      hasSession: Boolean(sessionId),
      hasToken: Boolean(resumeToken),
    })
    switch (verdict.action) {
      case 'end':
        forget()
        endReason = verdict.reason
        return set('ended')
      case 'retry':
        return scheduleRetry()
      case 'auth':
        if (verdict.dropToken) resumeToken = ''
        return set('auth', verdict.error)
      default:
        return set('failed', verdict.error)
    }
  }

  function scheduleRetry(): void {
    const delay = budget.nextDelay()
    if (delay === null) return set('disconnected', 'retry_exhausted')
    retryTimer = timers.setTimeout(() => void attempt('token'), delay)
    set('retry_wait')
  }

  return {
    async connectNew(totp) {
      if (disposed) return
      budget.resetRun()
      await attempt('new', totp)
    },
    async attachWithTotp(totp) {
      if (disposed || !sessionId) return
      budget.resetRun()
      // Over the rolling limit: do not consume the user's one-time code.
      if (!budget.canAttempt()) return set('auth', 'rate_limited')
      await attempt('totp', totp)
    },
    async retry() {
      if (disposed || !sessionId || !resumeToken) return
      budget.resetRun()
      await attempt('token')
    },
    wake() {
      if (!disposed && phase === 'retry_wait') void attempt('token')
    },
    pause() {
      if (disposed || phase !== 'retry_wait' || !sessionId || !resumeToken) return
      release()
      set('disconnected', 'login_required')
    },
    resume() {
      const stalled =
        phase === 'retry_wait' ||
        (phase === 'disconnected' &&
          (error === 'retry_exhausted' || error === 'rate_limited' || error === 'login_required'))
      if (disposed || !stalled || !sessionId || !resumeToken) return
      budget.clear()
      void attempt('token')
    },
    /** Plain disconnect: the remote terminal keeps running. */
    disconnect({ clearToken = false, reason = '' } = {}) {
      if (disposed) return
      const active = phase !== 'auth' && phase !== 'ended'
      release()
      if (clearToken) resumeToken = ''
      if (active) set('disconnected', reason)
      else notify()
    },
    terminate() {
      if (disposed || phase === 'ended') return false
      if (link?.terminate()) {
        release()
        forget()
        endReason = 'terminate_sent'
        set('ended')
        return true
      }
      release()
      set('disconnected', 'terminate_not_sent')
      return false
    },
    sendInput(bytes) {
      if (disposed || phase !== 'ready') return
      if (link?.sendInput(bytes) === 'overflow') {
        notice = 'input_overflow'
        notify()
      }
    },
    resize(cols, rows) {
      link?.resize(cols, rows)
    },
    /** Public state never includes tokens or codes. */
    snapshot: () => ({
      phase,
      error,
      notice,
      endReason,
      sessionId,
      reattached,
      canResume: Boolean(sessionId && resumeToken),
      attempt: budget.attempts,
    }),
    dispose() {
      if (disposed) return
      disposed = true
      release()
      forget()
    },
  }
}

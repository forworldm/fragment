/**
 * Protocol lifecycle of exactly one WebSocket: phase checks, two-way flow control, heartbeat,
 * timeouts and the input queue. It never reconnects, persists or touches the DOM.
 */
import {
  CLOSE_REASON, CONNECTION_LIMITS, FRAME, SSH_DEFAULT_WINDOW, SSH_MAX_DATA, SSH_MAX_WINDOW,
} from '../../config/ssh.ts'
import type { ConnectionEnd, ReadyInfo } from '../../types/ssh.ts'
import {
  decodeFrame, encodeClose, encodeCredit, encodeData, encodePing, encodePong, encodeResize,
  parseOpenError, parseReady, ProtocolError,
} from './protocol.ts'

export interface Timers {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

export const SYSTEM_TIMERS: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: id => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
}

export interface SocketLike {
  readyState: number
  bufferedAmount: number
  binaryType: string
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onclose: ((event: { code?: number }) => void) | null
  send(data: string | Uint8Array<ArrayBuffer>): void
  close(code?: number): void
}

export interface ConnectionHandlers {
  onReady(info: ReadyInfo): void
  onData(bytes: Uint8Array, consumed: () => void): void
  onInteractive(): void
  /** Fires at most once; local `stop()` / `terminate()` never trigger it. */
  onEnd(result: ConnectionEnd): void
}

export interface Connection {
  start(): void
  stop(): void
  sendInput(bytes: Uint8Array): 'accepted' | 'locked' | 'overflow'
  resize(cols: number, rows: number): boolean
  terminate(): boolean
}

export interface ConnectionOptions {
  url: string
  openText: string
  handlers: ConnectionHandlers
  initialWindow?: number
  socketFactory?: (url: string) => SocketLike
  timers?: Timers
  limits?: Partial<typeof CONNECTION_LIMITS>
}

type Phase = 'idle' | 'connecting' | 'awaiting_ready' | 'replaying' | 'interactive' | 'closed'
type TimerName = 'open' | 'heartbeat' | 'credit' | 'pump'

export function createConnection(options: ConnectionOptions): Connection {
  const { url, handlers, initialWindow = SSH_DEFAULT_WINDOW, timers = SYSTEM_TIMERS } = options
  const socketFactory = options.socketFactory ?? (target => new WebSocket(target) as unknown as SocketLike)
  const config = { ...CONNECTION_LIMITS, ...options.limits }
  let openText = options.openText
  let phase: Phase = 'idle'
  let socket: SocketLike | null = null
  let appReason: number | null = null
  let pingSentAt: number | null = null

  // Receive side: recvWindow + unconsumed + pendingCredit === initialWindow
  let recvWindow = initialWindow
  let pendingCredit = 0
  let replayToReceive = 0n
  let replayToConsume = 0

  // Send side
  let sendCredit = 0
  let queue: Uint8Array[] = []
  let queuedBytes = 0

  const timer: Partial<Record<TimerName, unknown>> = {}
  const disarm = (name: TimerName) => {
    if (timer[name] !== undefined) timers.clearTimeout(timer[name])
    delete timer[name]
  }
  const arm = (name: TimerName, ms: number, fn: () => void) => {
    disarm(name)
    timer[name] = timers.setTimeout(() => {
      delete timer[name]
      fn()
    }, ms)
  }
  const isReady = () => phase === 'replaying' || phase === 'interactive'

  function trySend(data: string | Uint8Array<ArrayBuffer>): boolean {
    if (!socket || socket.readyState !== 1) return false
    try {
      socket.send(data)
      return true
    }
    catch {
      return false
    }
  }

  function stop(): void {
    if (phase === 'closed') return
    phase = 'closed'
    for (const name of ['open', 'heartbeat', 'credit', 'pump'] as const) disarm(name)
    queue = []
    queuedBytes = 0
    openText = ''
    const current = socket
    socket = null
    if (!current) return
    current.onopen = current.onmessage = current.onerror = current.onclose = null
    try { current.close(1000) }
    catch { /* already closed */ }
  }

  function end(result: Partial<ConnectionEnd> & Pick<ConnectionEnd, 'kind'>): void {
    if (phase === 'closed') return
    const wasReady = isReady()
    stop()
    handlers.onEnd({ appReason, openError: null, wasReady, ...result })
  }

  const transportFailure = () => end({ kind: 'transport', code: 1006 })

  function flushCredit(): void {
    disarm('credit')
    if (!isReady() || pendingCredit === 0) return
    const delta = pendingCredit
    // Commit accounting only after send() returned normally.
    if (!trySend(encodeCredit(delta))) return transportFailure()
    pendingCredit -= delta
    recvWindow += delta
  }

  function maybeInteractive(): void {
    if (phase !== 'replaying' || replayToReceive !== 0n || replayToConsume !== 0) return
    phase = 'interactive'
    handlers.onInteractive()
  }

  function onData(body: Uint8Array): void {
    const size = body.byteLength
    if (size === 0) return
    if (size > recvWindow) throw new ProtocolError('Peer exceeded output window')
    recvWindow -= size
    const replay = replayToReceive < BigInt(size) ? Number(replayToReceive) : size
    replayToReceive -= BigInt(replay)
    replayToConsume += replay
    let settled = false
    handlers.onData(body.slice(), () => {
      if (settled) return
      settled = true
      if (!isReady()) return // stale connection: no credit, unlock or frames
      pendingCredit += size
      replayToConsume -= replay
      if (pendingCredit >= initialWindow / 4) flushCredit()
      else if (timer.credit === undefined) arm('credit', config.creditDelayMs, flushCredit)
      maybeInteractive()
    })
  }

  function pump(): void {
    disarm('pump')
    while (phase === 'interactive' && queue.length && sendCredit > 0) {
      if ((socket?.bufferedAmount ?? 0) >= config.maxBuffered) return arm('pump', config.pumpDelayMs, pump)
      const head = queue[0]!
      const size = Math.min(head.byteLength, sendCredit, SSH_MAX_DATA)
      if (!trySend(encodeData(head.subarray(0, size)))) return transportFailure()
      sendCredit -= size
      queuedBytes -= size
      if (size === head.byteLength) queue.shift()
      else queue[0] = head.subarray(size)
    }
  }

  function heartbeat(): void {
    if (!isReady()) return
    const now = timers.now()
    if (pingSentAt === null) {
      if (!trySend(encodePing())) return transportFailure()
      pingSentAt = now
    }
    else if (now - pingSentAt >= config.idleTimeoutMs + config.heartbeatMs) {
      // The check itself ran late (sleep / throttled tab): give queued messages one chance.
      return arm('heartbeat', config.wakeGraceMs, () => {
        if (pingSentAt !== null) return end({ kind: 'timeout' })
        arm('heartbeat', config.heartbeatMs, heartbeat)
      })
    }
    else if (now - pingSentAt >= config.idleTimeoutMs) {
      return end({ kind: 'timeout' })
    }
    arm('heartbeat', config.heartbeatMs, heartbeat)
  }

  function onReady(body: Uint8Array): void {
    const info = parseReady(body)
    disarm('open')
    phase = 'replaying'
    sendCredit = info.initialWindow
    replayToReceive = info.replaySize
    arm('heartbeat', config.heartbeatMs, heartbeat)
    handlers.onReady(info)
    maybeInteractive()
  }

  function onBinary(buffer: ArrayBuffer): void {
    const { type, body, ignorable } = decodeFrame(buffer)
    if (ignorable) return
    if (type === FRAME.CLOSE) {
      const reason = body[0]!
      if (reason > CLOSE_REASON.protocolError) throw new ProtocolError('Unknown CLOSE reason')
      appReason = reason
      return end({ kind: 'app_close' })
    }
    if (phase === 'awaiting_ready') {
      if (type !== FRAME.READY) throw new ProtocolError('Frame not allowed before READY')
      return onReady(body)
    }
    if (!isReady()) throw new ProtocolError('Binary frame before Open')

    pingSentAt = null
    switch (type) {
      case FRAME.DATA: return onData(body)
      case FRAME.PING:
        if (!trySend(encodePong())) transportFailure()
        return
      case FRAME.PONG: return
      case FRAME.CREDIT: {
        const delta = new DataView(body.buffer, body.byteOffset, 4).getUint32(0)
        if (delta < 1 || sendCredit + delta > SSH_MAX_WINDOW) throw new ProtocolError('Invalid CREDIT')
        sendCredit += delta
        return pump()
      }
      default: throw new ProtocolError('Unexpected frame after READY')
    }
  }

  function onMessage(data: unknown): void {
    try {
      if (typeof data !== 'string') return onBinary(data as ArrayBuffer)
      if (phase !== 'awaiting_ready') throw new ProtocolError('Unexpected text message')
      end({ kind: 'open_error', openError: parseOpenError(data) })
    }
    catch (err) {
      if (err instanceof ProtocolError) {
        if (isReady()) trySend(encodeClose(CLOSE_REASON.protocolError))
        return end({ kind: 'protocol' })
      }
      console.error(err) // local adapter failure: never blame the peer
      end({ kind: 'local' })
    }
  }

  return {
    start() {
      if (phase !== 'idle') return
      phase = 'connecting'
      let current: SocketLike
      try {
        current = socket = socketFactory(url)
      }
      catch {
        return transportFailure()
      }
      current.binaryType = 'arraybuffer'
      arm('open', config.connectTimeoutMs, () => end({ kind: 'timeout' }))
      current.onopen = () => {
        if (socket !== current) return
        phase = 'awaiting_ready'
        arm('open', config.readyTimeoutMs, () => end({ kind: 'timeout' }))
        const sent = trySend(openText)
        openText = '' // drop the credential-bearing text immediately
        if (!sent) transportFailure()
      }
      current.onmessage = (event) => { if (socket === current) onMessage(event.data) }
      current.onerror = () => {}
      current.onclose = (event) => { if (socket === current) end({ kind: 'transport', code: event?.code ?? 1006 }) }
    },
    stop,
    /** Accept or reject the whole chunk; input outside `interactive` is dropped, never replayed. */
    sendInput(bytes) {
      if (phase !== 'interactive') return 'locked'
      if (queuedBytes + bytes.byteLength > config.maxQueuedInput) return 'overflow'
      queue.push(bytes.slice())
      queuedBytes += bytes.byteLength
      pump()
      return 'accepted'
    },
    resize: (cols, rows) => isReady() && trySend(encodeResize(cols, rows)),
    /** True only when CLOSE(user_terminate) was actually handed to the socket. */
    terminate() {
      if (!isReady() || !trySend(encodeClose(CLOSE_REASON.userTerminate))) return false
      stop()
      return true
    },
  }
}

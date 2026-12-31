/**
 * Protocol lifecycle of exactly one WebSocket: phase checks, two-way flow control, heartbeat,
 * timeouts and the input queue. It never reconnects, persists or touches the DOM.
 */
import {
  CLOSE_REASON,
  CONNECTION_LIMITS,
  FRAME,
  SSH_DEFAULT_WINDOW,
  SSH_MAX_DATA,
  type ConnectionEnd,
  type ReadyInfo,
  type Timers,
} from '../../contract/terminal'
import { ReceiveWindow, ReplayGate, SendQueue } from './flow'
import { Heartbeat } from './heartbeat'
import {
  decodeFrame,
  encodeClose,
  encodeCredit,
  encodeData,
  encodePing,
  encodePong,
  encodeResize,
  parseOpenError,
  parseReady,
  ProtocolError,
} from './protocol'

export const SYSTEM_TIMERS: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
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
type TimerName = 'open' | 'credit' | 'pump'

export function createConnection(options: ConnectionOptions): Connection {
  const { url, handlers, initialWindow = SSH_DEFAULT_WINDOW, timers = SYSTEM_TIMERS } = options
  const socketFactory = options.socketFactory ?? ((target) => new WebSocket(target) as unknown as SocketLike)
  const config = { ...CONNECTION_LIMITS, ...options.limits }
  let openText = options.openText
  let phase: Phase = 'idle'
  let socket: SocketLike | null = null
  let appReason: number | null = null
  const inbound = new ReceiveWindow(initialWindow)
  const outbound = new SendQueue(config.maxQueuedInput)
  let replay = new ReplayGate(0n)
  const liveness = new Heartbeat(timers, config, {
    ping: () => trySend(encodePing()),
    dead: (reason) => (reason === 'timeout' ? end({ kind: 'timeout' }) : transportFailure()),
  })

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
    } catch {
      return false
    }
  }

  function stop(): void {
    if (phase === 'closed') return
    phase = 'closed'
    for (const name of ['open', 'credit', 'pump'] as const) disarm(name)
    liveness.stop()
    outbound.clear()
    openText = ''
    const current = socket
    socket = null
    if (!current) return
    current.onopen = current.onmessage = current.onerror = current.onclose = null
    try {
      current.close(1000)
    } catch {
      /* already closed */
    }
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
    if (!isReady() || inbound.pendingCredit === 0) return
    const delta = inbound.pendingCredit
    // Commit accounting only after send() returned normally.
    if (!trySend(encodeCredit(delta))) return transportFailure()
    inbound.commit(delta)
  }

  function maybeInteractive(): void {
    if (phase !== 'replaying' || !replay.done) return
    phase = 'interactive'
    handlers.onInteractive()
  }

  function onData(body: Uint8Array): void {
    const size = body.byteLength
    if (size === 0) return
    inbound.accept(size)
    const replayPart = replay.receive(size)
    let settled = false
    handlers.onData(body.slice(), () => {
      if (settled) return
      settled = true
      if (!isReady()) return // stale connection: no credit, unlock or frames
      inbound.release(size)
      replay.consume(replayPart)
      if (inbound.shouldFlush) flushCredit()
      else if (timer.credit === undefined) arm('credit', config.creditDelayMs, flushCredit)
      maybeInteractive()
    })
  }

  function pump(): void {
    disarm('pump')
    while (phase === 'interactive') {
      const chunk = outbound.next(SSH_MAX_DATA)
      if (!chunk) return
      if ((socket?.bufferedAmount ?? 0) >= config.maxBuffered) return arm('pump', config.pumpDelayMs, pump)
      if (!trySend(encodeData(chunk))) return transportFailure()
      outbound.commit(chunk.byteLength)
    }
  }

  function onReady(body: Uint8Array): void {
    const info = parseReady(body)
    disarm('open')
    phase = 'replaying'
    outbound.open(info.initialWindow)
    replay = new ReplayGate(info.replaySize)
    liveness.start()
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

    liveness.alive()
    switch (type) {
      case FRAME.DATA:
        return onData(body)
      case FRAME.PING:
        if (!trySend(encodePong())) transportFailure()
        return
      case FRAME.PONG:
        return
      case FRAME.CREDIT: {
        const delta = new DataView(body.buffer, body.byteOffset, 4).getUint32(0)
        outbound.grant(delta)
        return pump()
      }
      default:
        throw new ProtocolError('Unexpected frame after READY')
    }
  }

  function onMessage(data: unknown): void {
    try {
      if (typeof data !== 'string') return onBinary(data as ArrayBuffer)
      if (phase !== 'awaiting_ready') throw new ProtocolError('Unexpected text message')
      end({ kind: 'open_error', openError: parseOpenError(data) })
    } catch (err) {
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
      } catch {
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
      current.onmessage = (event) => {
        if (socket === current) onMessage(event.data)
      }
      current.onerror = () => {}
      current.onclose = (event) => {
        if (socket === current) end({ kind: 'transport', code: event?.code ?? 1006 })
      }
    },
    stop,
    /** Accept or reject the whole chunk; input outside `interactive` is dropped, never replayed. */
    sendInput(bytes) {
      if (phase !== 'interactive') return 'locked'
      if (!outbound.push(bytes)) return 'overflow'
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

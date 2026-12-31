import {
  DEFAULT_POLL_INTERVAL_MS,
  DISCOVERY_INTERVAL_MS,
  MIN_POLL_INTERVAL_MS,
  RECONNECT_MAX_MS,
  RECONNECT_MIN_MS,
  STREAM_FAILURE_LIMIT,
  WS_CANDIDATE_DELAY_MS,
  WS_OPEN_TIMEOUT_MS,
  WS_RETRY_WHILE_POLLING_MS,
} from '../config/constants.ts'
import type { DiscoveryResponse, StatsSnapshot, TransportState, WsCommand } from '../types/api.ts'
import { isAbortError } from './errors.ts'
import { fetchDiscovery, fetchFullSnapshot, validateSnapshot } from './nodesApi.ts'

export function resolveWsCandidates(apiBase: string, wsPath: string): string[] {
  const trimmed = wsPath.trim()
  if (!trimmed || trimmed === 'off' || trimmed === 'false') return []
  if (trimmed === 'auto') return [`${apiBase}/stream`, `${apiBase}/stats`]
  return [trimmed]
}

export function toWsUrl(candidate: string, stopped: boolean, baseHref: string): string {
  const url = new URL(candidate, baseHref)
  if (url.protocol === 'http:') url.protocol = 'ws:'
  else if (url.protocol === 'https:') url.protocol = 'wss:'
  if (stopped) url.searchParams.set('stopped', '1')
  return url.toString()
}

export interface StreamConfig {
  apiBase: string
  wsPath: string
  pollIntervalMs: number
}

export interface NodeStreamHandlers {
  onFullSnapshot(snapshot: StatsSnapshot): void
  onPartialSnapshot(snapshot: StatsSnapshot): void
  onDiscovery(discovery: DiscoveryResponse): void
  onTransport(state: TransportState, activeEndpoint: string): void
  onError(error: unknown): void
  hasCachedNodes(): boolean
}

export interface NodeStreamEnv {
  fetchImpl?: typeof fetch
  WebSocketImpl?: typeof WebSocket
  getBaseHref?: () => string
  isHidden?: () => boolean
  subscribeVisibility?: (listener: () => void) => () => void
  wsOpenTimeoutMs?: number
  wsCandidateDelayMs?: number
  wsRetryWhilePollingMs?: number
  reconnectMinMs?: number
  reconnectMaxMs?: number
  discoveryIntervalMs?: number
}

export interface NodeStreamController {
  start(): void
  stop(): void
  refreshNow(): Promise<void>
  setScope(nodeIds: string[] | null): void
}

const WS_OPEN = 1

/**
 * Framework-agnostic realtime snapshot transport: prefers WebSocket (with `/stream` -> `/stats`
 * candidate fallback and Bling's `subscribe`/`unsubscribe`/`stop`/`start` protocol),
 * automatically degrades to HTTP polling, and pushes results strictly via callbacks.
 */
export function createNodeStream(
  getConfig: () => StreamConfig,
  handlers: NodeStreamHandlers,
  env: NodeStreamEnv = {},
): NodeStreamController {
  const getFetch = () => env.fetchImpl ?? fetch
  const getWsCtor = () => env.WebSocketImpl ?? WebSocket
  const getBaseHref = env.getBaseHref ?? (() => window.location.href)
  const isHidden = env.isHidden ?? (() => (typeof document !== 'undefined' ? document.hidden : false))
  const subscribeVisibility = env.subscribeVisibility ?? ((listener: () => void) => {
    if (typeof document === 'undefined') return () => {}
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  })

  const openTimeoutMs = env.wsOpenTimeoutMs ?? WS_OPEN_TIMEOUT_MS
  const candidateDelayMs = env.wsCandidateDelayMs ?? WS_CANDIDATE_DELAY_MS
  const retryWhilePollingMs = env.wsRetryWhilePollingMs ?? WS_RETRY_WHILE_POLLING_MS
  const reconnectMinMs = env.reconnectMinMs ?? RECONNECT_MIN_MS
  const reconnectMaxMs = env.reconnectMaxMs ?? RECONNECT_MAX_MS
  const discoveryIntervalMs = env.discoveryIntervalMs ?? DISCOVERY_INTERVAL_MS

  let started = false
  let disposed = false
  let state: TransportState = 'connecting'
  let activeEndpoint = ''
  let ws: WebSocket | null = null
  let wsTimer: ReturnType<typeof setTimeout> | null = null
  let openTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let discoveryTimer: ReturnType<typeof setInterval> | null = null
  let pollAbort: AbortController | null = null
  let unsubVisibility: (() => void) | null = null
  let candidateIdx = 0
  let retryMs = reconnectMinMs
  let consecutiveFailures = 0
  let generation = 0
  let fullPushes = 0
  let snapshotRequest = 0
  let discoveryRequest = 0
  let desiredScope: string[] | null = null
  let appliedScope = new Set<string>()
  let wsIsScoped = false

  function emitTransport(nextState: TransportState, nextEndpoint = activeEndpoint) {
    state = nextState
    activeEndpoint = nextEndpoint
    handlers.onTransport(state, activeEndpoint)
  }

  function sendCommand(socket: WebSocket, cmd: WsCommand) {
    if (socket.readyState === WS_OPEN) {
      socket.send(JSON.stringify(cmd))
    }
  }

  function syncWsScope(socket: WebSocket) {
    const target = new Set(desiredScope ?? [])
    const toAdd = [...target].filter(id => !appliedScope.has(id))
    const toRemove = [...appliedScope].filter(id => !target.has(id))
    if (!toAdd.length && !toRemove.length) return

    // Pause before mutating so removing the last node never fires an unexpected mid-change frame.
    sendCommand(socket, { command: 'stop' })
    if (toAdd.length) sendCommand(socket, { command: 'subscribe', args: { nodes: toAdd } })
    if (toRemove.length) sendCommand(socket, { command: 'unsubscribe', args: { nodes: toRemove } })
    appliedScope = target
    wsIsScoped = target.size > 0
    if (!isHidden()) sendCommand(socket, { command: 'start' })
  }

  async function fetchFullOnce(signal?: AbortSignal): Promise<boolean> {
    const owner = generation
    const pushedBefore = fullPushes
    const request = ++snapshotRequest
    const stale = () => disposed || signal?.aborted || owner !== generation || pushedBefore !== fullPushes || request !== snapshotRequest
    try {
      const snap = await fetchFullSnapshot(getConfig().apiBase, signal, getFetch())
      if (stale()) return false
      handlers.onFullSnapshot(snap)
      consecutiveFailures = 0
      return true
    }
    catch (err) {
      if (isAbortError(err) || stale()) return false
      consecutiveFailures++
      if (consecutiveFailures >= STREAM_FAILURE_LIMIT || !handlers.hasCachedNodes()) {
        handlers.onError(err)
        emitTransport('error')
      }
      return false
    }
  }

  async function refreshDiscovery(signal?: AbortSignal): Promise<void> {
    const owner = generation
    const request = ++discoveryRequest
    try {
      const d = await fetchDiscovery(getConfig().apiBase, signal, getFetch())
      if (!signal?.aborted && !disposed && owner === generation && request === discoveryRequest) handlers.onDiscovery(d)
    }
    catch {
      // Some reverse proxies only forward `/stats` and `/history/*`; keep snapshot-derived state.
    }
  }

  function stopPolling() {
    pollAbort?.abort()
    pollAbort = null
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function startPolling(immediate = true) {
    if (pollAbort || disposed) return
    const ac = pollAbort = new AbortController()
    const interval = Math.max(MIN_POLL_INTERVAL_MS, getConfig().pollIntervalMs || DEFAULT_POLL_INTERVAL_MS)

    const tick = async () => {
      pollTimer = null
      if (ac.signal.aborted || disposed) return
      if (!isHidden()) {
        const ok = await fetchFullOnce(ac.signal)
        if (ok && !ac.signal.aborted && state !== 'live') {
          emitTransport('polling')
        }
      }
      if (!ac.signal.aborted && !disposed) {
        pollTimer = setTimeout(() => void tick(), interval)
      }
    }

    if (immediate) void tick()
    else pollTimer = setTimeout(() => void tick(), interval)
  }

  function clearWsTimers() {
    if (wsTimer !== null) { clearTimeout(wsTimer); wsTimer = null }
    if (openTimer !== null) { clearTimeout(openTimer); openTimer = null }
  }

  function connectWs() {
    if (disposed) return
    const cfg = getConfig()
    const candidates = resolveWsCandidates(cfg.apiBase, cfg.wsPath)
    if (!candidates.length) {
      emitTransport(state, '')
      startPolling(true)
      return
    }
    const candidate = candidates[candidateIdx % candidates.length]!
    const startStopped = Boolean(desiredScope && desiredScope.length > 0) || isHidden()
    if (!pollAbort && !handlers.hasCachedNodes()) emitTransport('connecting')

    let socket: WebSocket
    try {
      const WsCtor = getWsCtor()
      socket = new WsCtor(toWsUrl(candidate, startStopped, getBaseHref()))
    }
    catch {
      startPolling(true)
      wsTimer = setTimeout(connectWs, retryWhilePollingMs)
      return
    }

    ws = socket
    appliedScope = new Set()
    wsIsScoped = Boolean(desiredScope && desiredScope.length > 0)
    let gotMessage = false

    if (!isHidden()) {
      openTimer = setTimeout(() => {
        if (ws === socket && !gotMessage) socket.close()
      }, openTimeoutMs)
    }

    socket.onopen = () => {
      if (disposed || ws !== socket) { socket.close(); return }
      if (desiredScope && desiredScope.length > 0) {
        sendCommand(socket, { command: 'subscribe', args: { nodes: desiredScope } })
        appliedScope = new Set(desiredScope)
        wsIsScoped = true
      }
      if (!isHidden() && startStopped) {
        sendCommand(socket, { command: 'start' })
      }
    }

    socket.onmessage = (ev) => {
      if (disposed || ws !== socket || typeof ev.data !== 'string' || !ev.data) return
      try {
        const snap = validateSnapshot(JSON.parse(ev.data))
        if (!gotMessage) {
          gotMessage = true
          if (openTimer !== null) { clearTimeout(openTimer); openTimer = null }
          retryMs = reconnectMinMs
          consecutiveFailures = 0
          activeEndpoint = candidate
          stopPolling()
        }
        if (wsIsScoped) handlers.onPartialSnapshot(snap)
        else {
          fullPushes += 1
          handlers.onFullSnapshot(snap)
        }
        emitTransport('live', activeEndpoint)
      }
      catch {
        // Ignore malformed frame without tearing down valid cached data.
      }
    }

    socket.onerror = () => {
      // Handled cleanly in `onclose`.
    }

    socket.onclose = () => {
      if (disposed || ws !== socket) return
      clearWsTimers()
      ws = null
      emitTransport(state, '')

      if (gotMessage) {
        startPolling(true)
        wsTimer = setTimeout(connectWs, retryMs)
        retryMs = Math.min(retryMs * 2, reconnectMaxMs)
        return
      }

      const nextIdx = candidateIdx + 1
      if (nextIdx < candidates.length) {
        candidateIdx = nextIdx
        startPolling(false)
        wsTimer = setTimeout(connectWs, candidateDelayMs)
      }
      else {
        candidateIdx = 0
        startPolling(true)
        wsTimer = setTimeout(connectWs, retryWhilePollingMs)
      }
    }
  }

  function handleVisibilityChange() {
    if (disposed) return
    if (ws && ws.readyState === WS_OPEN) {
      sendCommand(ws, { command: isHidden() ? 'stop' : 'start' })
    }
    else if (!isHidden()) {
      void fetchFullOnce()
      void refreshDiscovery()
    }
  }

  return {
    start() {
      if (started) return
      started = true
      disposed = false
      unsubVisibility = subscribeVisibility(handleVisibilityChange)

      // Immediate HTTP snapshot for instant first paint (never blocks on WS handshake timeout).
      void fetchFullOnce().then((ok) => {
        if (ok && !disposed && state === 'connecting') emitTransport('polling')
      })
      void refreshDiscovery()
      discoveryTimer = setInterval(() => {
        if (!isHidden()) void refreshDiscovery()
      }, discoveryIntervalMs)

      connectWs()
    },

    stop() {
      disposed = true
      generation += 1
      started = false
      clearWsTimers()
      stopPolling()
      if (discoveryTimer !== null) { clearInterval(discoveryTimer); discoveryTimer = null }
      unsubVisibility?.()
      unsubVisibility = null
      if (ws) {
        const s = ws
        ws = null
        s.close()
      }
    },

    async refreshNow() {
      await Promise.all([fetchFullOnce(), refreshDiscovery()])
    },

    setScope(nodeIds) {
      const wasScoped = Boolean(desiredScope && desiredScope.length > 0)
      desiredScope = nodeIds && nodeIds.length > 0 ? [...new Set(nodeIds)] : null
      if (ws && ws.readyState === WS_OPEN) {
        syncWsScope(ws)
      }
      if (wasScoped && !desiredScope && !disposed) {
        void fetchFullOnce()
      }
    },
  }
}

import { ref, shallowRef } from 'vue'
import { onlineState } from '../domain/node.ts'
import { netRate } from '../domain/resources.ts'
import { BlingApiError, buildNodeStatsUrl, fetchBlingJson, isAbortError } from './client.ts'
import { config, normalizedApiBase } from './config.ts'
import type { BlingNode, DiscoveryResponse, StatsSnapshot, WsCommand } from './types.ts'

export type TransportState = 'connecting' | 'live' | 'polling' | 'error'

export interface SpeedSample {
  atMs: number
  rx: number
  tx: number
}

/** Ordered node cache keyed by `id`. `null` until the first snapshot arrives. */
export const nodes = shallowRef<BlingNode[] | null>(null)
/** Whether we have received at least one full snapshot (or discovery list). */
export const hasFullSnapshot = ref(false)
/** Global server snapshot `updated` timestamp (epoch ms). */
export const snapshotUpdated = ref(0)
/** Explicit server-judged `online` map from `GET /api/v1/nodes` discovery. */
export const discoveryOnline = shallowRef<Map<string, boolean>>(new Map())
export const transportState = ref<TransportState>('connecting')
export const activeWsEndpoint = ref<string>('')
export const nodesError = ref('')

/** Rolling throughput history (last 60 full snapshots) keyed by filter scope key. */
const KEEP_SAMPLES = 60
export const speedHistory = shallowRef<Map<string, SpeedSample[]>>(new Map())

// ---- Pure cache helpers (exported for unit tests) ----

export function validateSnapshot(value: unknown): StatsSnapshot {
  const s = value as Partial<StatsSnapshot> | null
  if (
    !s || typeof s !== 'object'
    || typeof s.updated !== 'number' || !Number.isFinite(s.updated)
    || !Array.isArray(s.servers)
    || !s.servers.every(n => n && typeof n === 'object' && typeof n.id === 'string' && n.id.length > 0)
  ) {
    throw new BlingApiError(200, 'bad_snapshot', '节点快照格式无效')
  }
  return s as StatsSnapshot
}

export function validateDiscovery(value: unknown): DiscoveryResponse {
  const d = value as Partial<DiscoveryResponse> | null
  if (
    !d || typeof d !== 'object'
    || typeof d.updated !== 'number' || !Number.isFinite(d.updated)
    || !Array.isArray(d.nodes)
    || !d.nodes.every(n => n && typeof n.id === 'string' && n.id.length > 0 && typeof n.online === 'boolean')
  ) {
    throw new BlingApiError(200, 'bad_discovery', '节点发现响应格式无效')
  }
  return d as DiscoveryResponse
}

/**
 * Full snapshot: deduplicate by `id` (preserving server display order) and
 * remove any node no longer present in the snapshot.
 */
export function applyFullSnapshot(servers: readonly BlingNode[]): BlingNode[] {
  const byId = new Map<string, BlingNode>()
  for (const s of servers) {
    if (typeof s.id === 'string' && s.id.length > 0) byId.set(s.id, s)
  }
  return [...byId.values()]
}

/**
 * Single-node snapshot or node-scoped WebSocket push:
 * ONLY updates (or appends) the included node(s); NEVER evicts other cached nodes.
 */
export function applyPartialSnapshot(current: readonly BlingNode[] | null, incoming: readonly BlingNode[]): BlingNode[] {
  const byId = new Map<string, BlingNode>()
  if (current) {
    for (const s of current) byId.set(s.id, s)
  }
  for (const s of incoming) {
    if (typeof s.id === 'string' && s.id.length > 0) byId.set(s.id, s)
  }
  return [...byId.values()]
}

/**
 * Discovery list reconciliation: removes nodes absent from `discovery.nodes`
 * and reorders retained cached nodes to match discovery order.
 */
export function reconcileWithDiscovery(
  current: readonly BlingNode[] | null,
  discovery: DiscoveryResponse,
): BlingNode[] | null {
  if (!current) return null
  const byId = new Map(current.map(n => [n.id, n]))
  const next: BlingNode[] = []
  for (const item of discovery.nodes) {
    const existing = byId.get(item.id)
    if (existing) next.push(existing)
  }
  return next
}

/** Build scope key for `speedHistory` matching HomeView's filter axis. */
export function scopeKeysForNode(node: BlingNode): string[] {
  const keys = ['*']
  const tags = Array.isArray(node.metadata?.tags) ? node.metadata.tags.filter(Boolean) : []
  if (tags.length) {
    for (const t of new Set(tags)) keys.push(`tag:${t}`)
  }
  else {
    keys.push('tag:')
  }
  const region = node.metadata?.region?.trim() ?? ''
  keys.push(`region:${region}`)
  const provider = node.metadata?.provider?.trim() ?? ''
  keys.push(`provider:${provider}`)
  return keys
}

function recordSpeedSample(list: readonly BlingNode[], atMs: number) {
  const totals = new Map<string, { rx: number, tx: number }>()
  totals.set('*', { rx: 0, tx: 0 })
  for (const n of list) {
    const isOn = onlineState(n, discoveryOnline.value.get(n.id)).online
    const r = isOn ? netRate(n) : { rx: 0, tx: 0 }
    for (const key of scopeKeysForNode(n)) {
      const acc = totals.get(key) ?? { rx: 0, tx: 0 }
      if (isOn) {
        acc.rx += r.rx ?? 0
        acc.tx += r.tx ?? 0
      }
      totals.set(key, acc)
    }
  }
  const next = new Map<string, SpeedSample[]>()
  for (const [key, total] of totals) {
    const prev = speedHistory.value.get(key) ?? []
    next.set(key, [...prev, { atMs, rx: total.rx, tx: total.tx }].slice(-KEEP_SAMPLES))
  }
  speedHistory.value = next
}

function commitFull(snap: StatsSnapshot) {
  const list = applyFullSnapshot(snap.servers)
  nodes.value = list
  hasFullSnapshot.value = true
  snapshotUpdated.value = snap.updated
  nodesError.value = ''
  recordSpeedSample(list, snap.updated || Date.now())
}

function commitPartial(snap: StatsSnapshot) {
  nodes.value = applyPartialSnapshot(nodes.value, snap.servers)
  if (snap.updated > snapshotUpdated.value) snapshotUpdated.value = snap.updated
}

/**
 * Fetch a single node snapshot via `GET /api/v1/nodes/stats/{node_id}`.
 * Updates only that node in the cache (never removes others).
 */
export async function fetchSingleNode(nodeId: string, signal?: AbortSignal): Promise<BlingNode> {
  const url = buildNodeStatsUrl(normalizedApiBase(), nodeId)
  const raw = await fetchBlingJson<unknown>(url, { cache: 'no-store', signal })
  const snap = validateSnapshot(raw)
  const found = snap.servers.find(s => s.id === nodeId) ?? snap.servers[0]
  if (!found) throw new BlingApiError(404, 'not_found', '节点不存在或已注销')
  commitPartial(snap)
  return found
}

/** Fetch `GET /api/v1/nodes` discovery list to sync server-judged `online` and evict deregistered nodes. */
export async function refreshDiscovery(signal?: AbortSignal): Promise<void> {
  try {
    const raw = await fetchBlingJson<unknown>(normalizedApiBase(), { cache: 'no-store', signal })
    const d = validateDiscovery(raw)
    discoveryOnline.value = new Map(d.nodes.map(n => [n.id, n.online]))
    if (d.updated >= snapshotUpdated.value && nodes.value) {
      nodes.value = reconcileWithDiscovery(nodes.value, d)
    }
  }
  catch {
    // Some reverse proxies only forward `/stats` and `/history/*`; keep snapshot-derived state.
  }
}

export function resolveWsCandidates(apiBase: string, wsPath: string): string[] {
  const trimmed = wsPath.trim()
  if (!trimmed || trimmed === 'off' || trimmed === 'false') return []
  if (trimmed === 'auto') return [`${apiBase}/stream`, `${apiBase}/stats`]
  return [trimmed]
}

function toWsUrl(candidate: string, stopped: boolean): string {
  const url = new URL(candidate, window.location.href)
  if (url.protocol === 'http:') url.protocol = 'ws:'
  else if (url.protocol === 'https:') url.protocol = 'wss:'
  if (stopped) url.searchParams.set('stopped', '1')
  return url.toString()
}

// ---- Singleton stream controller ----

const WS_OPEN_TIMEOUT_MS = 4000
const RECONNECT_MIN_MS = 1500
const RECONNECT_MAX_MS = 16000
const WS_RETRY_WHILE_POLLING_MS = 30000
const DISCOVERY_INTERVAL_MS = 60000
const FAILURE_LIMIT = 3

let started = false
let disposed = false
let ws: WebSocket | null = null
let wsTimer: ReturnType<typeof setTimeout> | null = null
let openTimer: ReturnType<typeof setTimeout> | null = null
let pollTimer: ReturnType<typeof setTimeout> | null = null
let discoveryTimer: ReturnType<typeof setInterval> | null = null
let pollAbort: AbortController | null = null
let candidateIdx = 0
let retryMs = RECONNECT_MIN_MS
let consecutiveFailures = 0
/** When non-null and non-empty, WS is scoped to these node IDs (partial updates only). */
let desiredScope: string[] | null = null
let appliedScope = new Set<string>()
let wsIsScoped = false

function sendCommand(socket: WebSocket, cmd: WsCommand) {
  if (socket.readyState === WebSocket.OPEN) {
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
  if (!document.hidden) sendCommand(socket, { command: 'start' })
}

async function fetchFullOnce(signal?: AbortSignal): Promise<boolean> {
  try {
    const raw = await fetchBlingJson<unknown>(`${normalizedApiBase()}/stats`, { cache: 'no-store', signal })
    if (signal?.aborted || disposed) return false
    commitFull(validateSnapshot(raw))
    consecutiveFailures = 0
    return true
  }
  catch (err) {
    if (isAbortError(err) || disposed) return false
    consecutiveFailures++
    if (consecutiveFailures >= FAILURE_LIMIT || !nodes.value) {
      nodesError.value = err instanceof Error ? err.message : '获取节点快照失败'
      transportState.value = 'error'
    }
    return false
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
  const interval = Math.max(1000, config.value.pollIntervalMs || 2000)

  const tick = async () => {
    pollTimer = null
    if (ac.signal.aborted || disposed) return
    if (!document.hidden) {
      const ok = await fetchFullOnce(ac.signal)
      if (ok && !ac.signal.aborted && transportState.value !== 'live') {
        transportState.value = 'polling'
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
  const candidates = resolveWsCandidates(normalizedApiBase(), config.value.wsPath)
  if (!candidates.length) {
    activeWsEndpoint.value = ''
    startPolling(true)
    return
  }
  const candidate = candidates[candidateIdx % candidates.length]!
  const startStopped = Boolean(desiredScope && desiredScope.length > 0) || document.hidden
  if (!pollAbort && !nodes.value) transportState.value = 'connecting'

  let socket: WebSocket
  try {
    socket = new WebSocket(toWsUrl(candidate, startStopped))
  }
  catch {
    startPolling(true)
    wsTimer = setTimeout(connectWs, WS_RETRY_WHILE_POLLING_MS)
    return
  }

  ws = socket
  appliedScope = new Set()
  wsIsScoped = Boolean(desiredScope && desiredScope.length > 0)
  let gotMessage = false

  if (!document.hidden) {
    openTimer = setTimeout(() => {
      if (ws === socket && !gotMessage) socket.close()
    }, WS_OPEN_TIMEOUT_MS)
  }

  socket.onopen = () => {
    if (disposed || ws !== socket) { socket.close(); return }
    if (desiredScope && desiredScope.length > 0) {
      sendCommand(socket, { command: 'subscribe', args: { nodes: desiredScope } })
      appliedScope = new Set(desiredScope)
      wsIsScoped = true
    }
    if (!document.hidden && startStopped) {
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
        retryMs = RECONNECT_MIN_MS
        consecutiveFailures = 0
        activeWsEndpoint.value = candidate
        stopPolling()
      }
      if (wsIsScoped) commitPartial(snap)
      else commitFull(snap)
      transportState.value = 'live'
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
    activeWsEndpoint.value = ''

    if (gotMessage) {
      // Previously healthy WS dropped: fall back to polling while backing off reconnect.
      startPolling(true)
      wsTimer = setTimeout(connectWs, retryMs)
      retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS)
      return
    }

    // Try the next candidate (e.g. `/stream` -> `/stats`) once right away before slow retry.
    const nextIdx = candidateIdx + 1
    if (nextIdx < candidates.length) {
      candidateIdx = nextIdx
      startPolling(false)
      wsTimer = setTimeout(connectWs, 150)
    }
    else {
      candidateIdx = 0
      startPolling(true)
      wsTimer = setTimeout(connectWs, WS_RETRY_WHILE_POLLING_MS)
    }
  }
}

function onVisibilityChange() {
  if (disposed) return
  if (ws && ws.readyState === WebSocket.OPEN) {
    sendCommand(ws, { command: document.hidden ? 'stop' : 'start' })
  }
  else if (!document.hidden) {
    void fetchFullOnce()
    void refreshDiscovery()
  }
}

/**
 * Optionally restrict WebSocket pushes to specific node IDs (using Bling's
 * `subscribe` / `unsubscribe` / `stop` / `start` commands). Pass `null` for all nodes.
 * When returning from scoped to full, we also fetch a fresh HTTP full snapshot so
 * no in-flight scoped frame can ever evict other cached nodes.
 */
export function setStreamScope(nodeIds: string[] | null): void {
  const wasScoped = Boolean(desiredScope && desiredScope.length > 0)
  desiredScope = nodeIds && nodeIds.length > 0 ? [...new Set(nodeIds)] : null
  if (ws && ws.readyState === WebSocket.OPEN) {
    syncWsScope(ws)
  }
  if (wasScoped && !desiredScope && !disposed) {
    void fetchFullOnce()
  }
}

export async function refreshNow(): Promise<void> {
  await Promise.all([fetchFullOnce(), refreshDiscovery()])
}

export function startStream(): void {
  if (started) return
  started = true
  disposed = false
  document.addEventListener('visibilitychange', onVisibilityChange)

  // Immediate HTTP snapshot for instant first paint (never blocks on WS handshake timeout).
  void fetchFullOnce().then((ok) => {
    if (ok && transportState.value === 'connecting') transportState.value = 'polling'
  })
  void refreshDiscovery()
  discoveryTimer = setInterval(() => {
    if (!document.hidden) void refreshDiscovery()
  }, DISCOVERY_INTERVAL_MS)

  connectWs()
}

export function stopStream(): void {
  disposed = true
  started = false
  clearWsTimers()
  stopPolling()
  if (discoveryTimer !== null) { clearInterval(discoveryTimer); discoveryTimer = null }
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (ws) {
    const s = ws
    ws = null
    s.close()
  }
}

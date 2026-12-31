import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import { applyFullSnapshot, applyPartialSnapshot, reconcileWithDiscovery } from '../domain/cache.ts'
import { appendSpeedSample, type SpeedSample } from '../domain/overview.ts'
import { formatApiError } from '../presentation/errors.ts'
import { fetchNodeSnapshot } from '../services/nodesApi.ts'
import { createNodeStream, type NodeStreamController, type NodeStreamEnv } from '../services/stream.ts'
import type { BlingNode, DiscoveryResponse, StatsSnapshot, TransportState } from '../types/api.ts'
import { useConfigStore } from './config.ts'

export const useNodesStore = defineStore('nodes', () => {
  const configStore = useConfigStore()

  /** Ordered node cache keyed by `id`. `null` until the first snapshot arrives. */
  const nodes = shallowRef<BlingNode[] | null>(null)
  /** Whether at least one full snapshot has been received. */
  const hasFullSnapshot = ref(false)
  /** Global server snapshot `updated` timestamp (epoch ms). */
  const snapshotUpdated = ref(0)
  /** Explicit server-judged `online` map from `GET /api/v1/nodes` discovery. */
  const discoveryOnline = shallowRef<Map<string, boolean>>(new Map())
  const transportState = ref<TransportState>('connecting')
  const activeWsEndpoint = ref('')
  const nodesError = ref('')
  /** Rolling throughput history (last 60 full snapshots) keyed by filter scope key. */
  const speedHistory = shallowRef<Map<string, SpeedSample[]>>(new Map())

  let cacheGeneration = 0
  let stream: NodeStreamController | null = null

  function commitFull(snap: StatsSnapshot): void {
    const list = applyFullSnapshot(snap.servers)
    nodes.value = list
    hasFullSnapshot.value = true
    snapshotUpdated.value = snap.updated
    nodesError.value = ''
    speedHistory.value = appendSpeedSample(
      speedHistory.value,
      list,
      discoveryOnline.value,
      snap.updated || Date.now(),
    )
  }

  function commitPartial(snap: StatsSnapshot): void {
    nodes.value = applyPartialSnapshot(nodes.value, snap.servers)
    if (snap.updated > snapshotUpdated.value) snapshotUpdated.value = snap.updated
  }

  function commitDiscovery(discovery: DiscoveryResponse): void {
    discoveryOnline.value = new Map(discovery.nodes.map(n => [n.id, n.online]))
    if (discovery.updated >= snapshotUpdated.value && nodes.value) {
      nodes.value = reconcileWithDiscovery(nodes.value, discovery)
    }
  }

  function ensureStream(env?: NodeStreamEnv): NodeStreamController {
    if (!stream) {
      stream = createNodeStream(
        () => ({
          apiBase: configStore.apiBase,
          wsPath: configStore.config.wsPath,
          pollIntervalMs: configStore.config.pollIntervalMs,
        }),
        {
          onFullSnapshot: commitFull,
          onPartialSnapshot: commitPartial,
          onDiscovery: commitDiscovery,
          onTransport(nextState, endpoint) {
            transportState.value = nextState
            activeWsEndpoint.value = endpoint
          },
          onError(err) {
            nodesError.value = formatApiError(err, '获取节点快照失败')
          },
          hasCachedNodes: () => Boolean(nodes.value),
        },
        env,
      )
    }
    return stream
  }

  function start(env?: NodeStreamEnv): void {
    ensureStream(env).start()
  }

  function stop(): void {
    stream?.stop()
    stream = null
  }

  /** Restart the stream with the current identity; `clear` also drops already fetched data. */
  function restart({ clear = false } = {}, env?: NodeStreamEnv): void {
    cacheGeneration += 1
    stop()
    activeWsEndpoint.value = ''
    if (clear) {
      nodes.value = null
      hasFullSnapshot.value = false
      snapshotUpdated.value = 0
      discoveryOnline.value = new Map()
      speedHistory.value = new Map()
      transportState.value = 'connecting'
    }
    nodesError.value = ''
    start(env)
  }

  async function refreshNow(): Promise<void> {
    await ensureStream().refreshNow()
  }

  /**
   * Optionally restrict WebSocket pushes to specific node IDs (`null` for all nodes).
   * Returning from scoped to full also triggers a fresh HTTP full snapshot.
   */
  function setStreamScope(nodeIds: string[] | null): void {
    ensureStream().setScope(nodeIds)
  }

  /**
   * Fetch a single node snapshot via `GET /api/v1/nodes/stats/{node_id}`.
   * Updates only that node in the cache (never removes others).
   */
  async function fetchSingleNode(nodeId: string, signal?: AbortSignal, fetchImpl?: typeof fetch): Promise<BlingNode> {
    const generation = cacheGeneration
    const { snapshot, node } = await fetchNodeSnapshot(configStore.apiBase, nodeId, signal, fetchImpl)
    if (generation === cacheGeneration && !signal?.aborted) commitPartial(snapshot)
    return node
  }

  function findNode(id: string): BlingNode | null {
    return nodes.value?.find(n => n.id === id) ?? null
  }

  return {
    nodes,
    hasFullSnapshot,
    snapshotUpdated,
    discoveryOnline,
    transportState,
    activeWsEndpoint,
    nodesError,
    speedHistory,
    commitFull,
    commitPartial,
    commitDiscovery,
    start,
    stop,
    restart,
    refreshNow,
    setStreamScope,
    fetchSingleNode,
    findNode,
  }
})

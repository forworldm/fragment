import { defineStore } from 'pinia'
import { ref, shallowRef, watch, type WatchStopHandle } from 'vue'
import {
  HOUR_MS,
  SPARK_COUNT,
  SPARK_REFRESH_MS,
  SPARK_UNAVAILABLE_COOLDOWN_MS,
} from '../config/constants.ts'
import { makeRange, MAX_SPAN_MS } from '../config/history.ts'
import { onlineState } from '../domain/node.ts'
import { pickProbes, probeList } from '../domain/probes.ts'
import { buildSparkBuckets, sparkKey, type SparkEntry } from '../domain/series.ts'
import { isDocumentHidden, observeVisibility } from '../platform/observers.ts'
import { BlingApiError, isAbortError } from '../services/errors.ts'
import { createHistoryClient, type HistoryClient } from '../services/historyApi.ts'
import { useConfigStore } from './config.ts'
import { useNodesStore } from './nodes.ts'

export const usePingSparkStore = defineStore('pingSpark', () => {
  const configStore = useConfigStore()
  const nodesStore = useNodesStore()
  let client: HistoryClient = createHistoryClient(() => configStore.apiBase)

  const sparks = shallowRef<Map<string, SparkEntry>>(new Map())
  /** True while the server reports `503 storage_unavailable` on probe history. */
  const storageUnavailable = ref(false)

  let unavailableUntil = 0
  let epoch = 0
  let running = false
  let controller: AbortController | null = null
  let users = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let stopWatch: WatchStopHandle | undefined
  let stopVisibility: (() => void) | undefined

  function setClient(custom: HistoryClient): void {
    client = custom
  }

  async function refresh(force = false): Promise<void> {
    const list = nodesStore.nodes
    const cfg = configStore.config
    if (running || !list?.length || !cfg.showPing || !cfg.showPingSparkline || isDocumentHidden()) return
    if (!force && Date.now() < unavailableUntil) return

    const startedIn = epoch
    running = true
    controller?.abort()
    const ac = controller = new AbortController()
    const { pingNames, pingProbes } = cfg
    const range = makeRange(HOUR_MS, MAX_SPAN_MS.minute)

    const tasks: { nodeId: string, target: string }[] = []
    const aliveNodes = new Set(list.map(n => n.id))
    for (const n of list) {
      if (!onlineState(n, nodesStore.discoveryOnline.get(n.id)).online) continue
      const selected = pickProbes(probeList(n), pingNames, pingProbes)
      for (const p of selected) tasks.push({ nodeId: n.id, target: p.target })
    }

    const next = new Map<string, SparkEntry>()
    for (const [k, v] of sparks.value) {
      const id = k.slice(0, k.indexOf('\0'))
      if (aliveNodes.has(id)) next.set(k, v)
    }

    let hit503 = false
    try {
      await Promise.all(tasks.map(async ({ nodeId, target }) => {
        if (hit503 || ac.signal.aborted) return
        const key = sparkKey(nodeId, target)
        try {
          const res = await client.probe(nodeId, target, range.from_ms, range.to_ms, 60, ac.signal)
          if (startedIn !== epoch || ac.signal.aborted) return
          const samples = buildSparkBuckets(res.data.points, res.data.interval_seconds || 60, res.meta, SPARK_COUNT)
          next.set(key, samples.length ? { state: 'ok', samples } : { state: 'empty' })
          storageUnavailable.value = false
        }
        catch (err) {
          if (isAbortError(err) || startedIn !== epoch || ac.signal.aborted) return
          if (err instanceof BlingApiError) {
            if (err.status === 503 || err.code === 'storage_unavailable') {
              hit503 = true
              storageUnavailable.value = true
              unavailableUntil = Date.now() + SPARK_UNAVAILABLE_COOLDOWN_MS
              ac.abort()
              return
            }
            if (err.status === 404) {
              next.set(key, { state: 'not_found' })
            }
          }
        }
      }))
      if (!hit503 && startedIn === epoch && !ac.signal.aborted) sparks.value = next
    }
    finally {
      if (controller === ac) controller = null
      if (startedIn === epoch) running = false
    }
  }

  function acquire(): void {
    if (users++) return
    stopWatch = watch(
      [
        // Compare each source value individually so live metric updates do not refresh history.
        () => nodesStore.nodes?.map(n => `${n.id}:${onlineState(n, nodesStore.discoveryOnline.get(n.id)).online ? 1 : 0}`).join('\0') ?? '',
        () => configStore.config.showPing,
        () => configStore.config.showPingSparkline,
        () => configStore.config.pingProbes,
        () => configStore.config.pingNames,
      ],
      () => { void refresh() },
      { immediate: true },
    )
    timer = setInterval(() => { void refresh() }, SPARK_REFRESH_MS)
    stopVisibility = observeVisibility((hidden) => {
      if (hidden) controller?.abort()
      else void refresh()
    })
  }

  function release(): void {
    if (users <= 0 || --users > 0) return
    epoch += 1
    running = false
    stopWatch?.()
    stopWatch = undefined
    clearInterval(timer)
    timer = undefined
    controller?.abort()
    controller = null
    stopVisibility?.()
    stopVisibility = undefined
  }

  /** Drop cached series and the 503 breaker after the website identity changed. */
  function reset(): void {
    epoch += 1
    controller?.abort()
    controller = null
    running = false
    unavailableUntil = 0
    sparks.value = new Map()
    storageUnavailable.value = false
    if (users) void refresh()
  }

  return { sparks, storageUnavailable, refresh, acquire, release, reset, setClient }
})

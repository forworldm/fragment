import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type WatchStopHandle } from 'vue'
import { onlineState } from '../domain/node.ts'
import { pickProbes, probeList } from '../domain/probes.ts'
import { buildSparkBuckets, type SparkSample } from '../domain/series.ts'
import { BlingApiError, isAbortError } from './client.ts'
import { config } from './config.ts'
import { fetchProbeHistory, HOUR_MS, makeRange, MAX_SPAN_MS } from './history.ts'
import { discoveryOnline, nodes } from './stream.ts'

const SPARK_COUNT = 24
const REFRESH_MS = 60_000
const UNAVAILABLE_COOLDOWN_MS = 120_000

export type SparkEntry =
  | { state: 'ok', samples: SparkSample[] }
  | { state: 'not_found' }
  | { state: 'empty' }

/** Keyed by `${nodeId}\0${target}` so IDs containing `/` or `:` never collide. */
export const sparkKey = (nodeId: string, target: string) => `${nodeId}\0${target}`

export const pingSparks = shallowRef<Map<string, SparkEntry>>(new Map())
/** True while the server reports `503 storage_unavailable` on probe history. */
export const sparkStorageUnavailable = ref(false)

let unavailableUntil = 0
let running = false
let controller: AbortController | null = null
let users = 0
let timer: ReturnType<typeof setInterval> | undefined
let stopWatch: WatchStopHandle | undefined

async function refresh(force = false) {
  const list = nodes.value
  if (running || !list?.length || !config.value.showPing || !config.value.showPingSparkline || document.hidden) return
  if (!force && Date.now() < unavailableUntil) return

  running = true
  controller?.abort()
  const ac = controller = new AbortController()
  const { pingNames, pingProbes } = config.value
  const range = makeRange(HOUR_MS, MAX_SPAN_MS.minute)

  const tasks: { nodeId: string, target: string }[] = []
  const aliveNodes = new Set(list.map(n => n.id))
  for (const n of list) {
    if (!onlineState(n, discoveryOnline.value.get(n.id)).online) continue
    const selected = pickProbes(probeList(n), pingNames, pingProbes)
    for (const p of selected) tasks.push({ nodeId: n.id, target: p.target })
  }

  const next = new Map<string, SparkEntry>()
  for (const [k, v] of pingSparks.value) {
    const id = k.slice(0, k.indexOf('\0'))
    if (aliveNodes.has(id)) next.set(k, v)
  }

  let hit503 = false
  try {
    await Promise.all(tasks.map(async ({ nodeId, target }) => {
      if (hit503 || ac.signal.aborted) return
      const key = sparkKey(nodeId, target)
      try {
        const res = await fetchProbeHistory(nodeId, target, range.from_ms, range.to_ms, 60, ac.signal)
        const samples = buildSparkBuckets(res.data.points, res.data.interval_seconds || 60, res.meta, SPARK_COUNT)
        next.set(key, samples.length ? { state: 'ok', samples } : { state: 'empty' })
        sparkStorageUnavailable.value = false
      }
      catch (err) {
        if (isAbortError(err)) return
        if (err instanceof BlingApiError) {
          if (err.status === 503 || err.code === 'storage_unavailable') {
            hit503 = true
            sparkStorageUnavailable.value = true
            unavailableUntil = Date.now() + UNAVAILABLE_COOLDOWN_MS
            ac.abort()
            return
          }
          if (err.status === 404) {
            next.set(key, { state: 'not_found' })
          }
        }
      }
    }))
    if (!hit503) pingSparks.value = next
  }
  finally {
    if (controller === ac) controller = null
    running = false
  }
}

function onVisible() {
  if (document.hidden) controller?.abort()
  else void refresh()
}

export function usePingSparks() {
  onMounted(() => {
    if (users++) return
    stopWatch = watch(
      [
        // Compare each source value so live metric updates do not refresh history.
        () => nodes.value?.map(n => `${n.id}:${onlineState(n, discoveryOnline.value.get(n.id)).online ? 1 : 0}`).join('\0') ?? '',
        () => config.value.showPing,
        () => config.value.showPingSparkline,
        () => config.value.pingProbes,
        () => config.value.pingNames,
      ],
      () => { void refresh() },
      { immediate: true },
    )
    timer = setInterval(() => { void refresh() }, REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
  })

  onBeforeUnmount(() => {
    if (--users) return
    stopWatch?.()
    clearInterval(timer)
    controller?.abort()
    document.removeEventListener('visibilitychange', onVisible)
  })
}

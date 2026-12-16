import { ref, shallowRef, type Ref } from 'vue'
import { HOUR_MS } from '../config/constants.ts'
import { makeRange, MAX_SPAN_MS, resolutionForSpan } from '../config/history.ts'
import { formatApiError } from '../presentation/errors.ts'
import type { LoadHistoryItem } from '../presentation/historyCharts.ts'
import { isAbortError } from '../services/errors.ts'
import type { HistoryClient } from '../services/historyApi.ts'
import type { HistoryEnvelope, ResourceHistoryData } from '../types/api.ts'

/** Coordinated loader for `history/resources` and dynamic `history/load` windows sharing one range. */
export function useResourceHistory(
  client: HistoryClient,
  nodeId: Ref<string>,
  hours: Ref<number>,
  loadPeriods: Ref<number[]>,
) {
  const resData = shallowRef<HistoryEnvelope<ResourceHistoryData> | null>(null)
  const resLoading = ref(false)
  const resError = ref('')
  const loadData = shallowRef<LoadHistoryItem[]>([])
  const loadLoading = ref(false)
  const loadError = ref('')
  let current: AbortController | undefined

  async function load(): Promise<void> {
    current?.abort()
    const ac = current = new AbortController()
    const id = nodeId.value
    const span = hours.value * HOUR_MS
    const resolution = resolutionForSpan(span)
    const range = makeRange(span, resolution === 60 ? MAX_SPAN_MS.minute : MAX_SPAN_MS.hour)

    resLoading.value = true
    resError.value = ''
    const resTask = client.resources(id, range.from_ms, range.to_ms, resolution, ac.signal)
      .then((env) => { resData.value = env })
      .catch((err) => {
        if (isAbortError(err)) return
        resData.value = null
        resError.value = formatApiError(err, '资源历史加载失败')
      })
      .finally(() => { if (current === ac) resLoading.value = false })

    const periods = loadPeriods.value
    loadError.value = ''
    if (!periods.length) {
      loadData.value = []
      loadLoading.value = false
      await resTask
      return
    }

    loadLoading.value = true
    const loadTask = Promise.allSettled(
      periods.map(p => client.load(id, range.from_ms, range.to_ms, resolution, p, ac.signal)),
    ).then((results) => {
      if (ac.signal.aborted) return
      const ok: LoadHistoryItem[] = []
      let firstErr: unknown = null
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') ok.push({ periodMs: periods[i]!, env: r.value })
        else if (!isAbortError(r.reason) && !firstErr) firstErr = r.reason
      })
      loadData.value = ok
      if (!ok.length && firstErr) {
        loadError.value = formatApiError(firstErr, '负载历史加载失败')
      }
    }).finally(() => { if (current === ac) loadLoading.value = false })

    await Promise.all([resTask, loadTask])
  }

  function abort(): void {
    current?.abort()
  }

  return { resData, resLoading, resError, loadData, loadLoading, loadError, load, abort }
}

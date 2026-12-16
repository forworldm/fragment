import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { HOUR_MS } from '../config/constants.ts'
import { makeRange, MAX_SPAN_MS, resolutionForSpan } from '../config/history.ts'
import { formatApiError } from '../presentation/errors.ts'
import type { LoadHistoryItem } from '../presentation/historyCharts.ts'
import { resolveHistoryStatus, shouldShowSkeleton } from '../presentation/historyStatus.ts'
import { isAbortError } from '../services/errors.ts'
import type { HistoryClient } from '../services/historyApi.ts'
import type { HistoryEnvelope, ResourceHistoryData } from '../types/api.ts'
import type { HistoryLoadOptions } from '../types/history.ts'

/**
 * Coordinated loader for `history/resources` and dynamic `history/load` windows sharing one range.
 * Silent refreshes retain existing data (including per-window load snapshots on partial failure) and report
 * failures via `resRefreshFailed` / `loadRefreshFailed` without error strings. Node/range changes invalidate
 * synchronously so stale snapshots never mix into a newly selected query.
 */
export function useResourceHistory(
  client: HistoryClient,
  nodeId: Ref<string>,
  hours: Ref<number>,
  loadPeriods: Ref<number[]>,
) {
  const resData = shallowRef<HistoryEnvelope<ResourceHistoryData> | null>(null)
  const resLoading = ref(false)
  const resSilent = ref(false)
  const resError = ref('')
  const resRefreshFailed = ref(false)
  const loadData = shallowRef<LoadHistoryItem[] | null>(null)
  const loadLoading = ref(false)
  const loadSilent = ref(false)
  const loadError = ref('')
  const loadRefreshFailed = ref(false)
  let current: AbortController | undefined
  let resKey: string | undefined
  let loadKey: string | undefined

  const resState = computed(() => ({
    hasData: resData.value !== null,
    loading: resLoading.value,
    silent: resSilent.value,
    hasError: resError.value !== '',
    refreshFailed: resRefreshFailed.value,
  }))
  const loadState = computed(() => ({
    hasData: loadData.value !== null,
    loading: loadLoading.value,
    silent: loadSilent.value,
    hasError: loadError.value !== '',
    refreshFailed: loadRefreshFailed.value,
  }))
  const resSkeleton = computed(() => shouldShowSkeleton(resState.value))
  const resStatus = computed(() => resolveHistoryStatus(resState.value))
  const loadSkeleton = computed(() => shouldShowSkeleton(loadState.value))
  const loadStatus = computed(() => resolveHistoryStatus(loadState.value))

  function clearAll(): void {
    abort()
    resKey = undefined
    loadKey = undefined
    resData.value = null
    resError.value = ''
    resRefreshFailed.value = false
    loadData.value = null
    loadError.value = ''
    loadRefreshFailed.value = false
  }

  // Clear synchronously before the parent's watcher fires so another node/range never feeds the shared axis.
  watch([nodeId, hours], clearAll, { flush: 'sync' })

  async function load(options?: HistoryLoadOptions): Promise<void> {
    const id = nodeId.value
    const periods = [...loadPeriods.value]
    const nextResKey = `${id}|${hours.value}`
    const nextLoadKey = `${nextResKey}|${periods.join(',')}`
    const resForeground = resLoading.value && !resSilent.value
    const loadForeground = loadLoading.value && !loadSilent.value
    // A timer must not cancel an in-flight foreground load for the same query.
    if (options?.silent && nextResKey === resKey && nextLoadKey === loadKey
      && (resForeground || loadForeground)) return
    abort()
    const ac = current = new AbortController()
    const span = hours.value * HOUR_MS
    const resolution = resolutionForSpan(span)
    const range = makeRange(span, resolution === 60 ? MAX_SPAN_MS.minute : MAX_SPAN_MS.hour, options?.nowMs)
    const wantSilent = Boolean(options?.silent)

    if (nextResKey !== resKey) {
      resKey = nextResKey
      resData.value = null
      resError.value = ''
      resRefreshFailed.value = false
    }
    if (nextLoadKey !== loadKey) {
      loadKey = nextLoadKey
      loadData.value = null
      loadError.value = ''
      loadRefreshFailed.value = false
    }

    resSilent.value = wantSilent && !resForeground && (resData.value !== null || resError.value !== '')
    resLoading.value = true
    const resTask = client.resources(id, range.from_ms, range.to_ms, resolution, ac.signal)
      .then((env) => {
        if (current !== ac) return
        resData.value = env
        resError.value = ''
        resRefreshFailed.value = false
      })
      .catch((err) => {
        if (isAbortError(err) || current !== ac) return
        if (resData.value === null) resError.value = formatApiError(err, '资源历史加载失败')
        else resRefreshFailed.value = true
      })
      .finally(() => {
        if (current === ac) {
          resLoading.value = false
          resSilent.value = false
        }
      })

    if (!periods.length) {
      loadData.value = []
      loadError.value = ''
      loadRefreshFailed.value = false
      loadLoading.value = false
      loadSilent.value = false
      await resTask
      return
    }

    loadSilent.value = wantSilent && !loadForeground && (loadData.value !== null || loadError.value !== '')
    loadLoading.value = true
    const loadTask = Promise.allSettled(
      periods.map(p => client.load(id, range.from_ms, range.to_ms, resolution, p, ac.signal)),
    ).then((results) => {
      if (ac.signal.aborted || current !== ac) return
      if (results.every(r => r.status === 'rejected' && isAbortError(r.reason))) return
      const previous = new Map((loadData.value ?? []).map(item => [item.periodMs, item]))
      const next: LoadHistoryItem[] = []
      let fulfilledCount = 0
      let firstError: string | undefined
      results.forEach((r, i) => {
        const periodMs = periods[i]!
        if (r.status === 'fulfilled') {
          fulfilledCount++
          next.push({ periodMs, env: r.value })
        }
        else {
          const retained = previous.get(periodMs)
          if (retained) next.push(retained)
          if (!isAbortError(r.reason)) firstError ??= formatApiError(r.reason, '负载历史加载失败')
        }
      })
      if (fulfilledCount > 0 || (firstError === undefined && loadData.value === null)) {
        loadData.value = next
      }
      loadError.value = loadData.value === null ? (firstError ?? '') : ''
      loadRefreshFailed.value = loadData.value !== null && firstError !== undefined
    }).finally(() => {
      if (current === ac) {
        loadLoading.value = false
        loadSilent.value = false
      }
    })

    await Promise.all([resTask, loadTask])
  }

  function abort(): void {
    const ac = current
    current = undefined
    ac?.abort()
    resLoading.value = false
    resSilent.value = false
    loadLoading.value = false
    loadSilent.value = false
  }

  return {
    resData,
    resLoading,
    resError,
    resRefreshFailed,
    resSkeleton,
    resStatus,
    loadData,
    loadLoading,
    loadError,
    loadRefreshFailed,
    loadSkeleton,
    loadStatus,
    load,
    abort,
  }
}

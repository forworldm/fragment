import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { HOUR_MS } from '../config/constants.ts'
import { makeRange, MAX_SPAN_MS, resolutionForSpan } from '../config/history.ts'
import { formatApiError } from '../presentation/errors.ts'
import type { ProbeHistoryResult } from '../presentation/historyCharts.ts'
import { BlingApiError, isAbortError } from '../services/errors.ts'
import type { HistoryClient } from '../services/historyApi.ts'
import type { HistoryLoadOptions, ProbeRequestState } from '../types/history.ts'

/**
 * Per-target probe history loader (lazy expand beyond preview limit, 404-aware) + legend selection.
 * Refreshes of the same node/range retain settled targets and publish each target as it settles;
 * only explicit loads or unsettled targets request a skeleton.
 */
export function useProbeHistory(
  client: HistoryClient,
  nodeId: Ref<string>,
  hours: Ref<number>,
  allTargets: Ref<string[]>,
  previewLimit: Ref<number>,
) {
  const expanded = ref(false)
  const hidden = ref<Set<string>>(new Set())
  const results = shallowRef<Map<string, ProbeHistoryResult>>(new Map())
  const requests = shallowRef<Map<string, ProbeRequestState>>(new Map())
  let current: AbortController | undefined
  let currentTargetsKey: string | undefined

  const activeTargets = computed(() =>
    expanded.value ? allTargets.value : allTargets.value.slice(0, previewLimit.value))
  const targetsKey = computed(() => activeTargets.value.join('\0'))
  /** True while some active target has never settled yet. */
  const initialLoading = computed(() =>
    activeTargets.value.some(t => (results.value.get(t)?.status ?? 'loading') === 'loading'))
  /** True only for non-silent loads (initial or manual reload), used by the range bar label. */
  const showLoading = computed(() =>
    initialLoading.value || activeTargets.value.some((t) => {
      const state = requests.value.get(t)
      return Boolean(state?.loading && !state.silent)
    }))

  // Reuse data only for the same node and range, even before the parent's load watcher runs.
  watch([nodeId, hours], clearResults, { flush: 'sync' })

  async function load(options?: HistoryLoadOptions): Promise<void> {
    if (options?.silent && currentTargetsKey === targetsKey.value
      && Array.from(requests.value.values()).some(state => state.loading && !state.silent)) return
    const previousRequests = requests.value
    abort()
    const ac = current = new AbortController()
    const targets = [...activeTargets.value]
    currentTargetsKey = targetsKey.value
    if (!targets.length) {
      results.value = new Map()
      requests.value = new Map()
      current = undefined
      currentTargetsKey = undefined
      return
    }
    const id = nodeId.value
    const span = hours.value * HOUR_MS
    const resolution = resolutionForSpan(span)
    const range = makeRange(span, resolution === 60 ? MAX_SPAN_MS.minute : MAX_SPAN_MS.hour, options?.nowMs)
    const wantSilent = Boolean(options?.silent)

    const initial = new Map<string, ProbeHistoryResult>()
    const pending = new Map<string, ProbeRequestState>()
    for (const target of targets) {
      const previous = results.value.get(target)
      const hasSettled = Boolean(previous && previous.status !== 'loading')
      initial.set(target, hasSettled ? previous! : { status: 'loading' })
      const previousRequest = previousRequests.get(target)
      pending.set(target, {
        loading: true,
        silent: wantSilent && hasSettled && !(previousRequest?.loading && !previousRequest.silent),
        refreshFailed: previousRequest?.refreshFailed ?? false,
      })
    }
    if (initial.size !== results.value.size || targets.some(t => initial.get(t) !== results.value.get(t))) {
      results.value = initial
    }
    requests.value = pending

    function settle(target: string, result: ProbeHistoryResult, refreshFailed: boolean): void {
      if (current !== ac || ac.signal.aborted) return
      if (results.value.get(target) !== result) results.value = new Map(results.value).set(target, result)
      requests.value = new Map(requests.value).set(target, { loading: false, silent: false, refreshFailed })
    }

    await Promise.all(targets.map(async (target) => {
      try {
        const env = await client.probe(id, target, range.from_ms, range.to_ms, resolution, ac.signal)
        settle(target, { status: 'ok', env }, false)
      }
      catch (err) {
        if (current !== ac || ac.signal.aborted) return
        const previous = initial.get(target)!
        if (isAbortError(err)) {
          settle(target, previous, pending.get(target)!.refreshFailed)
          return
        }
        const notFound = err instanceof BlingApiError && err.status === 404
        // A settled "ok" or "no history yet" result stays on screen; only a repeated 404 is not a failure.
        if (previous.status === 'ok' || previous.status === 'not_found') {
          const unchanged = previous.status === 'not_found' && notFound
          settle(target, previous, !unchanged)
          return
        }
        const result: ProbeHistoryResult = notFound
          ? { status: 'not_found' }
          : { status: 'error', message: formatApiError(err, '加载失败') }
        settle(target, result, false)
      }
    }))
    if (current !== ac || ac.signal.aborted) return
    currentTargetsKey = undefined
  }

  function toggleTarget(target: string): void {
    const next = new Set(hidden.value)
    if (next.has(target)) next.delete(target)
    else next.add(target)
    hidden.value = next
  }

  function soloTarget(target: string): void {
    const okTargets = activeTargets.value.filter(t => results.value.get(t)?.status === 'ok')
    const isSolo = okTargets.every(t => t === target || hidden.value.has(t)) && !hidden.value.has(target)
    hidden.value = new Set(isSolo ? [] : okTargets.filter(t => t !== target))
  }

  function showAllTargets(): void {
    hidden.value = new Set()
  }

  function reset(): void {
    clearResults()
    hidden.value = new Set()
    expanded.value = false
  }

  function abort(): void {
    const ac = current
    current = undefined
    currentTargetsKey = undefined
    ac?.abort()
    if (Array.from(requests.value.values()).some(state => state.loading)) {
      requests.value = new Map(Array.from(requests.value, ([target, state]) => [
        target,
        { ...state, loading: false, silent: false },
      ]))
    }
  }

  function clearResults(): void {
    abort()
    results.value = new Map()
    requests.value = new Map()
  }

  return {
    expanded,
    hidden,
    results,
    requests,
    activeTargets,
    targetsKey,
    initialLoading,
    showLoading,
    load,
    toggleTarget,
    soloTarget,
    showAllTargets,
    reset,
    abort,
  }
}

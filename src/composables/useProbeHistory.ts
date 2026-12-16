import { computed, ref, shallowRef, type Ref } from 'vue'
import { HOUR_MS } from '../config/constants.ts'
import { makeRange, MAX_SPAN_MS, resolutionForSpan } from '../config/history.ts'
import { formatApiError } from '../presentation/errors.ts'
import type { ProbeHistoryResult } from '../presentation/historyCharts.ts'
import { BlingApiError, isAbortError } from '../services/errors.ts'
import type { HistoryClient } from '../services/historyApi.ts'

/** Per-target probe history loader (lazy expand beyond preview limit, 404-aware) + legend selection. */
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
  let current: AbortController | undefined

  const activeTargets = computed(() =>
    expanded.value ? allTargets.value : allTargets.value.slice(0, previewLimit.value))
  const targetsKey = computed(() => activeTargets.value.join('\0'))
  const anyLoading = computed(() =>
    activeTargets.value.some(t => (results.value.get(t)?.status ?? 'loading') === 'loading'))

  async function load(): Promise<void> {
    current?.abort()
    const ac = current = new AbortController()
    const targets = activeTargets.value
    if (!targets.length) {
      results.value = new Map()
      return
    }
    const id = nodeId.value
    const span = hours.value * HOUR_MS
    const resolution = resolutionForSpan(span)
    const range = makeRange(span, resolution === 60 ? MAX_SPAN_MS.minute : MAX_SPAN_MS.hour)

    const initial = new Map<string, ProbeHistoryResult>()
    for (const t of targets) initial.set(t, { status: 'loading' })
    results.value = initial

    await Promise.all(targets.map(async (target) => {
      try {
        const env = await client.probe(id, target, range.from_ms, range.to_ms, resolution, ac.signal)
        if (ac.signal.aborted) return
        const next = new Map(results.value)
        next.set(target, { status: 'ok', env })
        results.value = next
      }
      catch (err) {
        if (isAbortError(err) || ac.signal.aborted) return
        const next = new Map(results.value)
        if (err instanceof BlingApiError && err.status === 404) {
          next.set(target, { status: 'not_found' })
        }
        else {
          next.set(target, { status: 'error', message: formatApiError(err, '加载失败') })
        }
        results.value = next
      }
    }))
  }

  function toggleTarget(target: string): void {
    const next = new Set(hidden.value)
    if (!next.delete(target)) next.add(target)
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
    hidden.value = new Set()
    expanded.value = false
  }

  function abort(): void {
    current?.abort()
  }

  return {
    expanded,
    hidden,
    results,
    activeTargets,
    targetsKey,
    anyLoading,
    load,
    toggleTarget,
    soloTarget,
    showAllTargets,
    reset,
    abort,
  }
}

import { computed, ref, shallowRef } from 'vue'
import { formatApiError } from '../presentation/errors.ts'
import { resolveHistoryStatus, shouldShowSkeleton } from '../presentation/historyStatus.ts'
import { isAbortError } from '../services/errors.ts'
import type { HistoryLoadOptions } from '../types/history.ts'

/**
 * Reusable `AbortController`-backed async query state.
 *
 * - `key` identifies the query (node, range, ...). Changing `key` invalidates prior data/errors immediately.
 * - Explicit loads (`silent: false`) and unsettled loads render a skeleton; silent auto-refreshes keep the
 *   visible data (or initial error text) and expose a compact pixel status (`loading` / `warning` / `null`).
 * - A failed refresh with prior data keeps that data and flips `refreshFailed` without replacing it with an error string;
 *   `error` is only populated when there is no data to show (initial load failure).
 */
export function useAbortableTask<T>(fallbackError: string) {
  const data = shallowRef<T | null>(null)
  const loading = ref(false)
  const silent = ref(false)
  const error = ref('')
  const refreshFailed = ref(false)
  let current: AbortController | undefined
  let dataKey: string | undefined

  const taskState = computed(() => ({
    hasData: data.value !== null,
    loading: loading.value,
    silent: silent.value,
    hasError: error.value !== '',
    refreshFailed: refreshFailed.value,
  }))
  const skeleton = computed(() => shouldShowSkeleton(taskState.value))
  const status = computed(() => resolveHistoryStatus(taskState.value))

  async function run(task: (signal: AbortSignal) => Promise<T>, key = '', options?: Pick<HistoryLoadOptions, 'silent'>): Promise<void> {
    // A timer must not cancel a foreground request for the same query.
    if (options?.silent && key === dataKey && loading.value && !silent.value) return
    abort()
    const ac = current = new AbortController()
    if (key !== dataKey) {
      dataKey = key
      data.value = null
      error.value = ''
      refreshFailed.value = false
    }
    const hasSettled = data.value !== null || error.value !== ''
    silent.value = Boolean(options?.silent) && hasSettled
    loading.value = true
    try {
      const result = await task(ac.signal)
      if (current !== ac) return
      data.value = result
      error.value = ''
      refreshFailed.value = false
    }
    catch (err) {
      if (isAbortError(err) || current !== ac) return
      if (data.value === null) error.value = formatApiError(err, fallbackError)
      else refreshFailed.value = true
    }
    finally {
      if (current === ac) {
        loading.value = false
        silent.value = false
      }
    }
  }

  function abort(): void {
    const ac = current
    current = undefined
    ac?.abort()
    loading.value = false
    silent.value = false
  }

  return { data, loading, error, refreshFailed, skeleton, status, run, abort }
}

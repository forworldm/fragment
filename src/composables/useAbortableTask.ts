import { ref, shallowRef } from 'vue'
import { formatApiError } from '../presentation/errors.ts'
import { isAbortError } from '../services/errors.ts'

/** Reusable `AbortController`-backed async query state (`data / loading / error`). */
export function useAbortableTask<T>(fallbackError: string) {
  const data = shallowRef<T | null>(null)
  const loading = ref(false)
  const error = ref('')
  let current: AbortController | undefined

  async function run(task: (signal: AbortSignal) => Promise<T>): Promise<void> {
    current?.abort()
    const ac = current = new AbortController()
    loading.value = true
    error.value = ''
    try {
      data.value = await task(ac.signal)
    }
    catch (err) {
      if (isAbortError(err)) return
      data.value = null
      error.value = formatApiError(err, fallbackError)
    }
    finally {
      if (current === ac) loading.value = false
    }
  }

  function abort(): void {
    current?.abort()
  }

  return { data, loading, error, run, abort }
}

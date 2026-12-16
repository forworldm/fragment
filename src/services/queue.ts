/**
 * FIFO concurrency-limited task queue with immediate removal of aborted waiters.
 * Running tasks are responsible for observing their own AbortSignal.
 */
export type TaskQueue = <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>

export function createQueue(limit: number): TaskQueue {
  const waiting = new Set<() => void>()
  let active = 0

  return function enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      function cancel() {
        waiting.delete(start)
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      }

      async function start() {
        waiting.delete(start)
        signal?.removeEventListener('abort', cancel)
        active++
        try {
          resolve(await task())
        }
        catch (err) {
          reject(err)
        }
        finally {
          active--
          waiting.values().next().value?.()
        }
      }

      if (signal?.aborted) {
        cancel()
        return
      }
      if (active < limit) {
        void start()
        return
      }
      waiting.add(start)
      signal?.addEventListener('abort', cancel, { once: true })
    })
  }
}

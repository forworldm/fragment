import { storeToRefs } from 'pinia'
import { onBeforeUnmount, onMounted } from 'vue'
import { usePingSparkStore } from '../stores/pingSpark.ts'

/** Bind the reference-counted 1-hour probe sparkline scheduler to the host view lifecycle. */
export function usePingSparks() {
  const store = usePingSparkStore()
  onMounted(() => store.acquire())
  onBeforeUnmount(() => store.release())
  const { sparks, storageUnavailable } = storeToRefs(store)
  return { sparks, storageUnavailable }
}

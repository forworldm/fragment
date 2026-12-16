import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { formatApiError } from '../presentation/errors.ts'
import { BlingApiError, isAbortError } from '../services/errors.ts'
import { useNodesStore } from '../stores/nodes.ts'

/** Direct-link & fresh single-node snapshot lookup (`GET /api/v1/nodes/stats/{node_id}`). */
export function useSingleNode(nodeId: Ref<string>) {
  const nodesStore = useNodesStore()
  const node = computed(() => nodesStore.findNode(nodeId.value))
  const loading = ref(false)
  const error = ref('')
  let current: AbortController | undefined

  async function load(id: string): Promise<void> {
    current?.abort()
    const ac = current = new AbortController()
    error.value = ''
    loading.value = !node.value
    try {
      await nodesStore.fetchSingleNode(id, ac.signal)
    }
    catch (err) {
      if (isAbortError(err)) return
      if (err instanceof BlingApiError && err.status === 404) {
        error.value = '节点不存在或已注销（HTTP 404）'
      }
      else if (!node.value) {
        error.value = formatApiError(err, '加载节点失败')
      }
    }
    finally {
      if (current === ac) loading.value = false
    }
  }

  watch(nodeId, id => { void load(id) }, { immediate: true })
  onBeforeUnmount(() => current?.abort())

  return { node, loading, error }
}

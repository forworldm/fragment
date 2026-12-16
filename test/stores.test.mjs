import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

import { sparkKey } from '../src/domain/series.ts'
import { BlingApiError } from '../src/services/errors.ts'
import { useConfigStore } from '../src/stores/config.ts'
import { useHomeFilterStore } from '../src/stores/homeFilter.ts'
import { useNodesStore } from '../src/stores/nodes.ts'
import { usePingSparkStore } from '../src/stores/pingSpark.ts'
import { useThemeStore } from '../src/stores/theme.ts'
import { makeNode } from './helpers.mjs'

test('config, theme, and homeFilter Pinia stores isolate state cleanly', async () => {
  setActivePinia(createPinia())
  const cfg = useConfigStore()
  await cfg.load(async () => new Response(JSON.stringify({ siteName: 'Demo', apiBase: '/custom/nodes/', defaultTheme: 'dark' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }))
  assert.equal(cfg.config.siteName, 'Demo')
  assert.equal(cfg.apiBase, '/custom/nodes')

  const theme = useThemeStore()
  theme.init()
  assert.equal(theme.dark, true)
  theme.toggle()
  assert.equal(theme.dark, false)
  theme.dispose()

  cfg.saveLocalOverrides({ showPrice: false, siteName: 'ignored' })
  assert.equal(cfg.hasLocalOverrides, true)
  assert.equal(cfg.config.showPrice, false)
  assert.equal(cfg.config.siteName, 'Demo')
  cfg.resetLocalOverrides()
  assert.equal(cfg.hasLocalOverrides, false)

  const filter = useHomeFilterStore()
  filter.axis = 'region'
  filter.query = 'sg'
  assert.equal(useHomeFilterStore().query, 'sg')
})

test('pingSpark store does not refetch on live metric updates (a1cff19 regression) and handles 404/503', async () => {
  setActivePinia(createPinia())
  const cfg = useConfigStore()
  const nodes = useNodesStore()
  const sparks = usePingSparkStore()

  let calls = 0
  let mode = 'ok'
  sparks.setClient({
    resources: async () => { throw new Error('unused') },
    load: async () => { throw new Error('unused') },
    traffic: async () => { throw new Error('unused') },
    dailyTraffic: async () => { throw new Error('unused') },
    availability: async () => { throw new Error('unused') },
    probe: async (_nodeId, target) => {
      calls++
      if (mode === '503') throw new BlingApiError(503, 'storage_unavailable')
      if (target === 'NEW') throw new BlingApiError(404, 'not_found')
      return {
        data: {
          node_key: 'n1',
          interval_seconds: 60,
          target_name: target,
          points: [{ at_ms: 0, latency_ms: 22, min_latency_ms: 20, max_latency_ms: 25, latency_variance_ms2: 1, packet_loss_percent: 0 }],
        },
        meta: { from_ms: 0, to_ms: 60_000, generated_at_ms: 60_000 },
      }
    },
  })

  const makeWithProbes = (cpuPct) => {
    const n = makeNode({ id: 'n1' })
    n.status.resources.cpu.total_pct = cpuPct
    n.status.ping_probes = [
      { target: 'CF', timestamp: 1, ping_count: 10, loss_count: 0, latency_sum_ms: 200, min_latency_ms: 18, max_latency_ms: 22, latency_variance_ms2: 1 },
      { target: 'NEW', timestamp: 1, ping_count: 10, loss_count: 0, latency_sum_ms: 200, min_latency_ms: 18, max_latency_ms: 22, latency_variance_ms2: 1 },
    ]
    return n
  }

  nodes.commitFull({ updated: 1000, servers: [makeWithProbes(10)] })
  sparks.acquire()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(calls, 2)
  assert.equal(sparks.sparks.get(sparkKey('n1', 'CF'))?.state, 'ok')
  assert.equal(sparks.sparks.get(sparkKey('n1', 'NEW'))?.state, 'not_found')

  // Live metric-only snapshot update must NOT trigger probe history refetch.
  nodes.commitFull({ updated: 2000, servers: [makeWithProbes(88)] })
  await nextTick()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(calls, 2)

  // Changing `pingProbes` config DOES trigger a refresh.
  cfg.saveLocalOverrides({ pingProbes: 1 })
  await nextTick()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(calls, 3)

  // 503 trips the circuit breaker and suppresses non-forced refreshes.
  mode = '503'
  await sparks.refresh(true)
  assert.equal(sparks.storageUnavailable, true)
  const after503 = calls
  await sparks.refresh(false)
  assert.equal(calls, after503)

  sparks.release()
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  buildLoadChart,
  buildMergedProbes,
  buildResourceCharts,
  resolveLinkedHistoryAxis,
} from '../src/presentation/historyCharts.ts'
import { resolveHistoryStatus, shouldShowSkeleton } from '../src/presentation/historyStatus.ts'

const STEP = 60_000

const resourcePoint = (at_ms, cpu = 10) => ({
  at_ms, cpu_percent: cpu, memory_percent: 20, disk_percent: 30, rx_bytes_per_second: 100, tx_bytes_per_second: 50,
  processes: 1, threads: 2, ipv4_tcp: 1, ipv4_udp: 0, ipv6_tcp: 0, ipv6_udp: 0,
})

const meta = (from, to) => ({ from_ms: from, to_ms: to, generated_at_ms: to })

/** `count` one-minute buckets starting at `from`. */
const resources = (from, count) => ({
  data: { node_key: 'n1', interval_seconds: 60, points: Array.from({ length: count }, (_, i) => resourcePoint(from + i * STEP, i + 1)) },
  meta: meta(from, from + count * STEP),
})

const load = (from, count) => ({
  periodMs: 60_000,
  env: {
    data: {
      node_key: 'n1', interval_seconds: 60, window_ms: 60_000,
      points: Array.from({ length: count }, (_, i) => ({ at_ms: from + i * STEP, load: i + 0.5 })),
    },
    meta: meta(from, from + count * STEP),
  },
})

const probe = (target, from, count) => ({
  data: {
    node_key: 'n1', interval_seconds: 60, target_name: target,
    points: Array.from({ length: count }, (_, i) => ({
      at_ms: from + i * STEP, latency_ms: 20 + i, min_latency_ms: 19, max_latency_ms: 25,
      latency_variance_ms2: 1, packet_loss_percent: 0,
    })),
  },
  meta: meta(from, from + count * STEP),
})

test('resolveLinkedHistoryAxis uses the newest axis across resources, load windows and ok probes only', () => {
  const probes = new Map([
    ['CF', { status: 'ok', env: probe('CF', 120_000, 3) }],
    ['NEW', { status: 'not_found' }],
    ['BAD', { status: 'error', message: 'x' }],
    ['WAIT', { status: 'loading' }],
  ])
  const axis = resolveLinkedHistoryAxis({
    resources: resources(0, 3),
    loads: [load(0, 3)],
    probeTargets: ['CF', 'NEW', 'BAD', 'WAIT', 'UNKNOWN'],
    probes,
  }, 60)
  assert.deepEqual(axis, { fromMs: 120_000, toMs: 300_000, intervalSeconds: 60 })

  // Without any usable response there is nothing to align to.
  assert.equal(resolveLinkedHistoryAxis({ resources: null, loads: null, probeTargets: ['CF'], probes: new Map() }, 60), null)
  // Envelopes at another resolution never define the axis.
  assert.equal(resolveLinkedHistoryAxis({
    resources: { data: { interval_seconds: 3600, points: [] }, meta: meta(0, 7_200_000) },
    loads: [],
    probeTargets: [],
    probes: new Map(),
  }, 60), null)
})

test('ping and network, fetched independently, share one axis after one of them kept an older snapshot', () => {
  // Network (resources) + load failed to refresh and still hold the window [0, 5min).
  const staleResources = resources(0, 5)
  const staleLoad = load(0, 5)
  // Ping refreshed successfully and moved two buckets ahead: [2min, 7min).
  const freshProbe = probe('CF', 2 * STEP, 5)
  const probes = new Map([['CF', { status: 'ok', env: freshProbe }]])

  const axis = resolveLinkedHistoryAxis({
    resources: staleResources, loads: [staleLoad], probeTargets: ['CF'], probes,
  }, 60)
  assert.deepEqual(axis, { fromMs: 2 * STEP, toMs: 7 * STEP, intervalSeconds: 60 })

  const network = buildResourceCharts(staleResources, 1, axis)
  const loadChart = buildLoadChart([staleLoad], 1, axis)
  const ping = buildMergedProbes(['CF'], probes, new Set(), false, 1, new Map(), axis)

  for (const view of [{ times: network.aligned.times, from: network.aligned.fromMs, to: network.aligned.toMs },
    { times: loadChart.times, from: loadChart.fromMs, to: loadChart.toMs },
    { times: ping.times, from: ping.fromMs, to: ping.toMs }]) {
    assert.deepEqual(view.times, [2, 3, 4, 5, 6].map(m => m * STEP), 'every cursor-linked chart uses identical buckets')
    assert.equal(view.from, 2 * STEP)
    assert.equal(view.to, 7 * STEP)
  }
  assert.deepEqual(network.ticks, ping.ticks)

  // Old samples before the new axis are truncated, buckets the old snapshot never had stay empty (never zero-filled).
  assert.deepEqual(network.aligned.points.map(p => p?.cpu_percent ?? null), [3, 4, 5, null, null])
  assert.deepEqual(loadChart.series[0].values, [2.5, 3.5, 4.5, null, null])
  assert.deepEqual(ping.entries[0].values, [20, 21, 22, 23, 24])
  assert.equal(network.hasChartData, true)
})

test('a retained snapshot entirely outside the newest axis renders an empty chart on that axis, not stale points', () => {
  const stale = resources(0, 3)
  const axis = { fromMs: 10 * STEP, toMs: 13 * STEP, intervalSeconds: 60 }
  const charts = buildResourceCharts(stale, 1, axis)
  assert.equal(charts.aligned.observedCount, 0)
  assert.deepEqual(charts.aligned.times, [10, 11, 12].map(m => m * STEP))
  assert.ok(charts.aligned.points.every(p => p === null))
})

test('a linked group with no valid interval stays empty without falling back to malformed axes', () => {
  for (const interval of [undefined, null, 0, -60, NaN, Infinity]) {
    const res = resources(0, 3)
    const loadItem = load(0, 3)
    const ping = probe('CF', 0, 3)
    for (const env of [res, loadItem.env, ping]) env.data.interval_seconds = interval
    const probes = new Map([['CF', { status: 'ok', env: ping }]])
    const axis = resolveLinkedHistoryAxis({ resources: res, loads: [loadItem], probeTargets: ['CF'], probes }, 60)
    assert.equal(axis, null)
    const resChart = buildResourceCharts(res, 1, axis)
    assert.equal(resChart.aligned, null)
    assert.equal(resChart.hasChartData, false)
    assert.equal(buildLoadChart([loadItem], 1, axis), null)
    const probeChart = buildMergedProbes(['CF'], probes, new Set(), false, 1, new Map(), axis)
    assert.deepEqual(probeChart.times, [])
    assert.deepEqual(probeChart.entries[0].values, [])
    assert.equal(probeChart.hasAnyChartData, false)
  }
})

test('skeleton and pixel square are mutually exclusive for every task state', () => {
  for (let bits = 0; bits < 32; bits++) {
    const state = {
      hasData: Boolean(bits & 1),
      loading: Boolean(bits & 2),
      silent: Boolean(bits & 4),
      hasError: Boolean(bits & 8),
      refreshFailed: Boolean(bits & 16),
    }
    if (shouldShowSkeleton(state)) {
      assert.equal(resolveHistoryStatus(state), null, `skeleton must hide the square for ${JSON.stringify(state)}`)
    }
    if (!state.loading && !state.refreshFailed) {
      assert.equal(resolveHistoryStatus(state), null, 'idle and error-free tasks render no square')
    }
  }
})

test('merged probe legend squares never coexist with the merged chart skeleton or split-card skeletons', () => {
  const ok = { status: 'ok', env: probe('CF', 0, 3) }
  const results = {
    loading: { status: 'loading' },
    ok,
    not_found: { status: 'not_found' },
    error: { status: 'error', message: 'boom' },
  }
  const requestStates = []
  for (const loading of [false, true]) {
    for (const silent of [false, true]) {
      for (const refreshFailed of [false, true]) requestStates.push({ loading, silent, refreshFailed })
    }
  }
  let skeletonCases = 0
  for (const a of Object.keys(results)) {
    for (const b of Object.keys(results)) {
      for (const ra of requestStates) {
        for (const rb of requestStates) {
          const view = buildMergedProbes(
            ['A', 'B'],
            new Map([['A', results[a]], ['B', results[b]]]),
            new Set(), false, 1,
            new Map([['A', ra], ['B', rb]]),
          )
          if (view.showSkeleton) {
            skeletonCases++
            assert.deepEqual(view.entries.map(e => e.legendStatus), [null, null])
          }
          for (const e of view.entries) {
            if (e.skeleton) assert.equal(e.indicator, null, 'split card skeleton hides its own square')
          }
        }
      }
    }
  }
  assert.ok(skeletonCases > 0)
})

test('NodeView feeds one linked axis to both the resource and probe sections and shows no failure banner', () => {
  const view = fs.readFileSync(new URL('../src/views/NodeView.vue', import.meta.url), 'utf8')
  assert.match(view, /resolveLinkedHistoryAxis\(/)
  assert.equal(view.match(/:shared-axis="sharedAxis"/g)?.length, 2)
  assert.doesNotMatch(view, /部分历史刷新失败|显示上次结果/)
})

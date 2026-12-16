import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createPinia, disposePinia } from 'pinia'
import * as Vue from 'vue'
import { useAbortableTask } from '../src/composables/useAbortableTask.ts'
import { useNodeHistory } from '../src/composables/useNodeHistory.ts'
import { useResourceHistory } from '../src/composables/useResourceHistory.ts'
import { historyStatusLabel, resolveHistoryStatus, shouldShowSkeleton } from '../src/presentation/historyStatus.ts'
import { BlingApiError } from '../src/services/errors.ts'
import { loadSfc, makeHost } from './sfc.mjs'

const { nextTick, ref, effectScope } = Vue

const deferred = () => {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const unavailable = () => new BlingApiError(503, 'storage_unavailable')

function replaceGlobal(t, key, value) {
  const had = Object.hasOwn(globalThis, key)
  const desc = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  t.after(() => {
    if (had && desc) Object.defineProperty(globalThis, key, desc)
    else delete globalThis[key]
  })
}

const StatusDot = await loadSfc('components/history/HistoryStatusDot.vue')

test('historyStatus maps initial/manual loads to skeletons and silent refreshes/failures to pixel squares', () => {
  assert.equal(shouldShowSkeleton({ hasData: false, loading: true, silent: false, hasError: false, refreshFailed: false }), true)
  assert.equal(resolveHistoryStatus({ hasData: false, loading: true, silent: false, hasError: false, refreshFailed: false }), null)
  // An interrupted initial load resumed by visibilitychange (`silent: true`) still shows a skeleton.
  assert.equal(shouldShowSkeleton({ hasData: false, loading: true, silent: true, hasError: false, refreshFailed: false }), true)
  assert.equal(shouldShowSkeleton({ hasData: true, loading: true, silent: false, hasError: false, refreshFailed: false }), true)
  assert.equal(resolveHistoryStatus({ hasData: true, loading: true, silent: false, hasError: false, refreshFailed: false }), null)
  assert.equal(shouldShowSkeleton({ hasData: true, loading: true, silent: true, hasError: false, refreshFailed: false }), false)
  assert.equal(resolveHistoryStatus({ hasData: true, loading: true, silent: true, hasError: false, refreshFailed: false }), 'loading')
  assert.equal(resolveHistoryStatus({ hasData: true, loading: false, silent: false, hasError: false, refreshFailed: true }), 'warning')
  assert.equal(resolveHistoryStatus({ hasData: true, loading: false, silent: false, hasError: false, refreshFailed: false }), null)
  // First-load error shows the original error text instead of a duplicate square, except while silently retrying.
  assert.equal(resolveHistoryStatus({ hasData: false, loading: false, silent: false, hasError: true, refreshFailed: false }), null)
  assert.equal(shouldShowSkeleton({ hasData: false, loading: true, silent: true, hasError: true, refreshFailed: false }), false)
  assert.equal(resolveHistoryStatus({ hasData: false, loading: true, silent: true, hasError: true, refreshFailed: false }), 'loading')
  assert.equal(historyStatusLabel(null), undefined)
  assert.ok(historyStatusLabel('loading'))
  assert.ok(historyStatusLabel('warning'))
})

test('useAbortableTask distinguishes manual skeleton reloads from silent refreshes and preserves retained data on failure', async () => {
  const task = useAbortableTask('failed')
  const first = deferred()
  const p1 = task.run(() => first.promise, 'node-a|6')
  assert.equal(task.skeleton.value, true)
  assert.equal(task.status.value, null)
  first.resolve('a1')
  await p1
  assert.equal(task.data.value, 'a1')
  assert.equal(task.skeleton.value, false)
  assert.equal(task.status.value, null)

  // Silent auto-refresh keeps data and exposes the loading square without a skeleton.
  const silentPending = deferred()
  const p2 = task.run(() => silentPending.promise, 'node-a|6', { silent: true })
  assert.equal(task.data.value, 'a1')
  assert.equal(task.skeleton.value, false)
  assert.equal(task.status.value, 'loading')
  silentPending.resolve('a2')
  await p2
  assert.equal(task.data.value, 'a2')
  assert.equal(task.status.value, null)

  // Failed silent refresh keeps prior data, keeps `error` empty, and flips `status` to `warning`.
  await task.run(async () => { throw unavailable() }, 'node-a|6', { silent: true })
  assert.equal(task.data.value, 'a2')
  assert.equal(task.error.value, '')
  assert.equal(task.refreshFailed.value, true)
  assert.equal(task.status.value, 'warning')

  // Aborting a retry preserves the warning status so stale data is not masked as fresh.
  const aborted = deferred()
  const pAbort = task.run(() => aborted.promise, 'node-a|6', { silent: true })
  assert.equal(task.status.value, 'loading')
  task.abort()
  assert.equal(task.loading.value, false)
  assert.equal(task.status.value, 'warning')
  aborted.resolve('ignored')
  await pAbort
  assert.equal(task.data.value, 'a2')

  // Manual reload shows a skeleton, and still retains prior data with a warning if it fails.
  const manualFail = deferred()
  const pManualFail = task.run(() => manualFail.promise, 'node-a|6')
  assert.equal(task.skeleton.value, true)
  assert.equal(task.status.value, null)
  manualFail.reject(unavailable())
  await pManualFail
  assert.equal(task.data.value, 'a2')
  assert.equal(task.status.value, 'warning')

  // Recovery clears the warning state.
  await task.run(async () => 'a3', 'node-a|6', { silent: true })
  assert.equal(task.data.value, 'a3')
  assert.equal(task.refreshFailed.value, false)
  assert.equal(task.status.value, null)

  // Changing key clears prior data immediately and shows a skeleton even if `silent` is passed.
  const other = deferred()
  const pOther = task.run(() => other.promise, 'node-a|24', { silent: true })
  assert.equal(task.data.value, null)
  assert.equal(task.skeleton.value, true)
  assert.equal(task.status.value, null)
  other.resolve('b1')
  await pOther
  assert.equal(task.data.value, 'b1')
})

test('useAbortableTask keeps initial-load error during silent retry and shows skeleton on manual retry', async () => {
  const task = useAbortableTask('failed')
  await task.run(async () => { throw unavailable() }, 'k')
  assert.match(task.error.value, /503/)
  assert.equal(task.refreshFailed.value, false)
  assert.equal(task.status.value, null)

  const silentRetry = deferred()
  const pSilent = task.run(() => silentRetry.promise, 'k', { silent: true })
  assert.equal(task.skeleton.value, false)
  assert.equal(task.status.value, 'loading')
  assert.match(task.error.value, /503/)
  silentRetry.reject(unavailable())
  await pSilent
  assert.match(task.error.value, /503/)
  assert.equal(task.status.value, null)

  const manualRetry = deferred()
  const pManual = task.run(() => manualRetry.promise, 'k')
  assert.equal(task.skeleton.value, true)
  assert.equal(task.status.value, null)
  manualRetry.resolve('ok')
  await pManual
  assert.equal(task.error.value, '')
  assert.equal(task.data.value, 'ok')
  assert.equal(task.status.value, null)
})

test('silent refresh does not cancel an in-flight foreground load for the same query', async () => {
  const task = useAbortableTask('加载失败')
  const deferred = []
  const fg = task.run(signal => new Promise((resolve, reject) => {
    deferred.push({ signal, resolve, reject })
  }), 'node-a|24', { silent: false })

  assert.equal(task.skeleton.value, true)
  const bg = task.run(() => Promise.resolve('stale'), 'node-a|24', { silent: true })
  assert.equal(deferred.length, 1, 'silent run is skipped while foreground is in flight')
  assert.equal(deferred[0].signal.aborted, false)
  assert.equal(task.skeleton.value, true)

  deferred[0].resolve('fresh')
  await Promise.all([fg, bg])
  assert.equal(task.data.value, 'fresh')
  assert.equal(task.skeleton.value, false)
  assert.equal(task.status.value, null)
})

test('a timer cannot replace a foreground task, but a changed query supersedes it', async () => {
  const task = useAbortableTask('failed')
  await task.run(async () => 'cached', 'a')
  const manual = deferred()
  let foregroundSignal
  const foreground = task.run(signal => { foregroundSignal = signal; return manual.promise }, 'a')
  let timerStarted = false
  await task.run(async () => { timerStarted = true; return 'timer' }, 'a', { silent: true })
  assert.equal(timerStarted, false)
  assert.equal(foregroundSignal.aborted, false)
  assert.equal(task.skeleton.value, true)
  manual.resolve('manual')
  await foreground
  assert.equal(task.data.value, 'manual')

  const obsolete = deferred()
  const old = task.run(signal => { foregroundSignal = signal; return obsolete.promise }, 'a')
  await task.run(async () => 'other node', 'b', { silent: true })
  assert.equal(foregroundSignal.aborted, true)
  obsolete.resolve('late old node')
  await old
  assert.equal(task.data.value, 'other node')
})

function resourceHarness(initialPeriods = [60_000]) {
  const calls = { resources: [], load: [] }
  const client = {
    resources: (...args) => { const d = deferred(); calls.resources.push({ ...d, args }); return d.promise },
    load: (...args) => { const d = deferred(); calls.load.push({ ...d, args }); return d.promise },
  }
  const nodeId = ref('node-a')
  const hours = ref(6)
  const periods = ref(initialPeriods)
  const scope = effectScope()
  const history = scope.run(() => useResourceHistory(client, nodeId, hours, periods))
  return { history, calls, nodeId, hours, periods, scope }
}
const env = tag => ({ data: { tag, points: [], interval_seconds: 60 }, meta: { from_ms: 0, to_ms: 60_000, generated_at_ms: 60_000 } })

test('useResourceHistory differentiates manual vs silent refresh, retains snapshots on failure, and clears synchronously on node/range change', async (t) => {
  const { history, calls, hours, scope } = resourceHarness()
  t.after(() => scope.stop())
  assert.equal(history.loadData.value, null)

  const first = history.load({ nowMs: 1_000_000 })
  assert.equal(history.resSkeleton.value, true)
  assert.equal(history.loadSkeleton.value, true)
  calls.resources[0].resolve(env('r1'))
  calls.load[0].resolve(env('l1'))
  await first
  assert.equal(history.resData.value.data.tag, 'r1')
  assert.equal(history.resStatus.value, null)
  assert.equal(history.loadStatus.value, null)

  const silent = history.load({ silent: true, nowMs: 1_060_000 })
  assert.equal(history.resSkeleton.value, false)
  assert.equal(history.loadSkeleton.value, false)
  assert.equal(history.resStatus.value, 'loading')
  assert.equal(history.loadStatus.value, 'loading')
  const prevLoad = history.loadData.value
  calls.resources[1].reject(unavailable())
  calls.load[1].reject(unavailable())
  await silent
  assert.equal(history.resData.value.data.tag, 'r1')
  assert.equal(history.loadData.value, prevLoad)
  assert.equal(history.resError.value, '')
  assert.equal(history.loadError.value, '')
  assert.equal(history.resRefreshFailed.value, true)
  assert.equal(history.loadRefreshFailed.value, true)
  assert.equal(history.resStatus.value, 'warning')
  assert.equal(history.loadStatus.value, 'warning')

  const manual = history.load({ nowMs: 1_120_000 })
  assert.equal(history.resSkeleton.value, true)
  assert.equal(history.loadSkeleton.value, true)
  calls.resources[2].resolve(env('r2'))
  calls.load[2].resolve(env('l2'))
  await manual
  assert.equal(history.resStatus.value, null)
  assert.equal(history.loadStatus.value, null)

  // Changing range invalidates synchronously even before `load()` is called.
  hours.value = 24
  assert.equal(history.resData.value, null)
  assert.equal(history.loadData.value, null)
  const ranged = history.load()
  assert.equal(history.resSkeleton.value, true)
  calls.resources[3].resolve(env('r3'))
  calls.load[3].resolve(env('l3'))
  await ranged
  assert.equal(history.resData.value.data.tag, 'r3')
})

test('resources keep initial error text during silent retries; timers cannot cancel foreground loads', async (t) => {
  const { history, calls, scope } = resourceHarness()
  t.after(() => scope.stop())
  const first = history.load()
  calls.resources[0].reject(unavailable())
  calls.load[0].reject(unavailable())
  await first
  assert.match(history.resError.value, /503/)
  assert.match(history.loadError.value, /503/)
  assert.equal(history.resStatus.value, null)
  assert.equal(history.loadStatus.value, null)

  const retry = history.load({ silent: true })
  assert.equal(history.resSkeleton.value, false)
  assert.equal(history.loadSkeleton.value, false)
  assert.equal(history.resStatus.value, 'loading')
  assert.equal(history.loadStatus.value, 'loading')
  calls.resources[1].reject(unavailable())
  calls.load[1].reject(unavailable())
  await retry
  assert.equal(history.resStatus.value, null)
  assert.equal(history.loadStatus.value, null)
  assert.match(history.resError.value, /503/)
  assert.match(history.loadError.value, /503/)

  const manual = history.load()
  await history.load({ silent: true })
  assert.equal(calls.resources.length, 3)
  assert.equal(calls.load.length, 3)
  assert.equal(calls.resources[2].args[4].aborted, false)
  assert.equal(calls.load[2].args[5].aborted, false)
  assert.equal(history.resSkeleton.value, true)
  assert.equal(history.loadSkeleton.value, true)
  calls.resources[2].resolve(env('recovered'))
  calls.load[2].resolve(env('recovered load'))
  await manual
  assert.equal(history.resStatus.value, null)
  assert.equal(history.loadStatus.value, null)
})

test('partial load refresh keeps failed windows with warning status and clears on recovery', async (t) => {
  const { history, calls, scope } = resourceHarness([60_000, 300_000])
  t.after(() => scope.stop())
  const first = history.load()
  const oldMinute = env('minute-old')
  const oldFive = env('five-old')
  calls.resources[0].resolve(env('r1'))
  calls.load[0].resolve(oldMinute)
  calls.load[1].resolve(oldFive)
  await first

  const refresh = history.load({ silent: true })
  const newMinute = env('minute-new')
  calls.resources[1].resolve(env('r2'))
  calls.load[2].resolve(newMinute)
  calls.load[3].reject(unavailable())
  await refresh
  assert.deepEqual(history.loadData.value, [
    { periodMs: 60_000, env: newMinute },
    { periodMs: 300_000, env: oldFive },
  ])
  assert.equal(history.loadError.value, '')
  assert.equal(history.loadStatus.value, 'warning')
  assert.equal(history.resStatus.value, null)

  const recover = history.load({ silent: true })
  calls.resources[2].resolve(env('r3'))
  calls.load[4].resolve(env('minute-empty'))
  calls.load[5].resolve(env('five-new'))
  await recover
  assert.equal(history.loadStatus.value, null)
  assert.equal(history.loadRefreshFailed.value, false)
})

test('useResourceHistory preserves partial initial load and shows error when all initial load windows fail', async (t) => {
  const { history, calls, periods, scope } = resourceHarness([60_000, 300_000])
  t.after(() => scope.stop())
  const first = history.load()
  calls.resources[0].resolve(env('r1'))
  calls.load[0].reject(unavailable())
  calls.load[1].reject(unavailable())
  await first
  assert.equal(history.loadData.value, null)
  assert.match(history.loadError.value, /503/)
  assert.equal(history.loadStatus.value, null)

  periods.value = [60_000, 900_000]
  const partial = history.load({ silent: true })
  assert.equal(history.loadData.value, null)
  assert.equal(history.loadSkeleton.value, true, 'newly changed loadPeriods always show skeleton')
  assert.equal(history.resSkeleton.value, false, 'already-loaded resources stay silent when only loadPeriods change')
  assert.equal(history.resStatus.value, 'loading')
  const kept = env('fifteen')
  calls.resources[1].resolve(env('r2'))
  calls.load[2].reject(unavailable())
  calls.load[3].resolve(kept)
  await partial
  assert.deepEqual(history.loadData.value, [{ periodMs: 900_000, env: kept }])
  assert.equal(history.loadError.value, '')
  assert.equal(history.loadStatus.value, 'warning')
  assert.equal(history.resStatus.value, null)
})

test('useNodeHistory runs timer and visibility resume silently while initial load, range change, and manual reloadAll show skeletons', async (t) => {
  const timers = []
  const listeners = new Map()
  const doc = {
    hidden: false,
    addEventListener: (event, fn) => listeners.set(event, fn),
    removeEventListener: event => listeners.delete(event),
  }
  replaceGlobal(t, 'document', doc)
  replaceGlobal(t, 'setInterval', (cb) => { const id = { cb }; timers.push(id); return id })
  replaceGlobal(t, 'clearInterval', () => {})

  const pending = []
  replaceGlobal(t, 'fetch', (input, options) => new Promise((resolve, reject) => {
    pending.push({ url: new URL(input, 'https://example.test'), signal: options.signal, resolve, reject })
  }))
  const flushOk = async (from = 0) => {
    const seen = []
    for (let i = 0; i < 10; i++) {
      while (pending.length) {
        const req = pending.shift()
        seen.push(req)
        const step = Number(req.url.searchParams.get('resolution_s') ?? 180)
        req.resolve(new Response(JSON.stringify({
          data: { points: [], interval_seconds: step },
          meta: { from_ms: from, to_ms: from + step * 1000, generated_at_ms: from + step * 1000 },
        }), { status: 200, headers: { 'content-type': 'application/json' } }))
      }
      await nextTick()
      await new Promise(r => setImmediate(r))
      if (!pending.length) break
    }
    await nextTick()
    return seen
  }

  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const { renderer, root } = makeHost()
  const nodeId = ref('node-a')
  const resHours = ref(1)
  const loadPeriods = ref([60_000])
  const allTargets = ref(['CF'])
  let history
  const app = renderer.createApp({
    setup() {
      history = useNodeHistory({
        nodeId,
        loadPeriods,
        allTargets,
        probePreviewLimit: ref(2),
        ranges: { resHours, trafficHours: ref(6), dailyHours: ref(168), availDays: ref(30) },
      })
      return () => null
    },
  })
  app.use(pinia)
  app.mount(root)
  try {
    // 1. Initial load shows skeletons (shared history queue runs up to 4 fetches concurrently).
    assert.equal(history.availability.skeleton.value, true)
    assert.equal(history.traffic.skeleton.value, true)
    assert.equal(history.dailyTraffic.skeleton.value, true)
    assert.equal(history.resources.resSkeleton.value, true)
    assert.equal(history.resources.loadSkeleton.value, true)
    assert.equal(history.probes.showLoading.value, true)
    assert.equal((await flushOk(0)).length, 6)
    assert.equal(history.availability.status.value, null)
    assert.equal(history.resources.resStatus.value, null)
    assert.equal(history.probes.showLoading.value, false)

    // 2. 60s timer is silent and preserves syncTime.
    history.syncTime.value = 30_000
    timers[0].cb()
    assert.equal(history.syncTime.value, 30_000)
    assert.equal(history.availability.skeleton.value, false)
    assert.equal(history.availability.status.value, 'loading')
    assert.equal(history.resources.resSkeleton.value, false)
    assert.equal(history.resources.resStatus.value, 'loading')
    assert.equal(history.resources.loadSkeleton.value, false)
    assert.equal(history.resources.loadStatus.value, 'loading')
    assert.equal(history.probes.showLoading.value, false)
    const timerReqs = await flushOk(60_000)
    assert.equal(timerReqs.length, 6)
    const toValues = new Set(timerReqs.filter(r => /\/(resources|load|probes)\b/.test(r.url.pathname)).map(r => r.url.searchParams.get('to_ms')))
    assert.equal(toValues.size, 1, 'simultaneous linked-cursor requests share one anchor timestamp')

    // 3. Visibility resume is silent.
    doc.hidden = true
    listeners.get('visibilitychange')()
    doc.hidden = false
    listeners.get('visibilitychange')()
    assert.equal(history.traffic.skeleton.value, false)
    assert.equal(history.traffic.status.value, 'loading')
    assert.equal(history.resources.resSkeleton.value, false)
    assert.equal(history.resources.resStatus.value, 'loading')
    assert.equal((await flushOk(120_000)).length, 6)

    // 4. Manual reloadAll (even with a truthy click event argument) shows skeletons and resets syncTime.
    history.syncTime.value = 60_000
    history.reloadAll(/** @type {any} */ ({ type: 'click' }))
    assert.equal(history.syncTime.value, null)
    assert.equal(history.availability.skeleton.value, true)
    assert.equal(history.traffic.skeleton.value, true)
    assert.equal(history.dailyTraffic.skeleton.value, true)
    assert.equal(history.resources.resSkeleton.value, true)
    assert.equal(history.resources.loadSkeleton.value, true)
    assert.equal(history.probes.showLoading.value, true)
    timers[0].cb()
    assert.ok(pending.every(req => !req.signal.aborted), 'timer must leave foreground requests running')
    assert.equal(history.availability.skeleton.value, true)
    assert.equal(history.resources.resSkeleton.value, true)
    assert.equal(history.probes.showLoading.value, true)
    assert.equal((await flushOk(180_000)).length, 6)

    // 5. Range change triggers skeleton.
    resHours.value = 6
    await nextTick()
    assert.equal(history.resources.resSkeleton.value, true)
    assert.equal(history.probes.showLoading.value, true)
    assert.equal((await flushOk(240_000)).length, 3)

    // One coordinated group when range and both lists change in the same tick.
    resHours.value = 24
    loadPeriods.value = [60_000, 300_000]
    allTargets.value = ['CF', 'GOOGLE']
    await nextTick()
    const grouped = await flushOk(300_000)
    assert.equal(grouped.length, 5)
    assert.ok(grouped.every(req => !req.signal.aborted))
    assert.equal(new Set(grouped.map(req => req.url.searchParams.get('to_ms'))).size, 1)

    // A node change already requests the new lists; their watchers must not duplicate it.
    nodeId.value = 'node-b'
    loadPeriods.value = [900_000]
    allTargets.value = ['NEW']
    await nextTick()
    const switched = await flushOk(360_000)
    assert.equal(switched.length, 6)
    assert.ok(switched.every(req => !req.signal.aborted))
  }
  finally { app.unmount() }
})

test('HistoryStatusDot renders nothing when idle and renders bare square without title, text, or error details when active', async () => {
  const { renderer, root, all } = makeHost()
  const status = ref(null)
  const app = renderer.createApp({ render: () => Vue.h(StatusDot, { status: status.value }) })
  app.mount(root)
  try {
    assert.equal(all(root).filter(el => el.type === 'span').length, 0)
    status.value = 'loading'
    await nextTick()
    const loading = all(root).find(el => el.props.class === 'status-square')
    assert.ok(loading)
    assert.equal(loading.props['data-status'], 'loading')
    assert.equal(loading.props.title, undefined)
    assert.equal(loading.props.tabindex, undefined)
    assert.equal(loading.props.role, 'img')
    assert.ok(typeof loading.props['aria-label'] === 'string' && loading.props['aria-label'].length > 0)
    assert.ok(all(root).every(el => el.type !== 'text' || !el.text.trim()))

    status.value = 'warning'
    await nextTick()
    const warning = all(root).find(el => el.props.class === 'status-square')
    assert.ok(warning)
    assert.equal(warning.props['data-status'], 'warning')
    assert.equal(warning.props.title, undefined)
    assert.doesNotMatch(warning.props['aria-label'], /503|storage|HTTP/i)

    status.value = null
    await nextTick()
    assert.equal(all(root).filter(el => el.props.class === 'status-square').length, 0)
  }
  finally { app.unmount() }
})

test('Availability, Traffic, and Resource templates place independent pixel squares, show skeletons only when requested, and keep charts mounted on silent refresh', async () => {
  const { renderer, root, all, hasClass } = makeHost()
  let chartMounts = 0
  let chartUnmounts = 0
  const seen = []
  const StubChart = {
    props: ['times', 'domainFrom', 'domainTo'],
    setup(props) {
      Vue.onMounted(() => { chartMounts++ })
      Vue.onBeforeUnmount(() => { chartUnmounts++ })
      return () => {
        seen.push({ times: [...props.times], from: props.domainFrom, to: props.domainTo })
        return Vue.h('canvas')
      }
    },
  }
  const StubAvail = { setup: () => () => Vue.h('div', { class: 'avail-stub' }) }

  const resEnv = {
    data: {
      node_key: 'n1', interval_seconds: 60,
      points: [{ at_ms: 0, cpu_percent: 10, memory_percent: 20, disk_percent: 30, rx_bytes_per_second: 10, tx_bytes_per_second: 10, processes: 1, threads: 2, ipv4_tcp: 1, ipv4_udp: 0, ipv6_tcp: 0, ipv6_udp: 0 }],
    },
    meta: { from_ms: 0, to_ms: 120_000, generated_at_ms: 120_000 },
  }
  const loadItems = [{ periodMs: 60_000, env: { data: { node_key: 'n1', interval_seconds: 60, window_ms: 60_000, points: [{ at_ms: 0, load: 0.5 }] }, meta: { from_ms: 0, to_ms: 120_000, generated_at_ms: 120_000 } } }]
  const availEnv = { data: { node_key: 'n1', points: [{ day: '2026-01-01', online_percent: 100 }] }, meta: { from_ms: 0, to_ms: 86_400_000, generated_at_ms: 86_400_000 } }
  const trafficEnv = { data: { node_key: 'n1', interval_seconds: 180, points: [{ at_ms: 0, rx_mib: 5, tx_mib: 2 }] }, meta: { from_ms: 0, to_ms: 360_000, generated_at_ms: 360_000 } }
  const dayStart = Date.parse('2026-01-01T00:00:00Z')
  const dailyEnv = { data: { node_key: 'n1', points: [{ day: '2026-01-01', rx_mib: 5, tx_mib: 2 }] }, meta: { from_ms: dayStart, to_ms: dayStart + 86_400_000, generated_at_ms: dayStart + 86_400_000 } }

  const state = Vue.reactive({
    availSkeleton: false, availStatus: null, availError: '', availData: availEnv,
    trafficSkeleton: false, trafficStatus: null, trafficError: '', trafficData: trafficEnv,
    dailySkeleton: false, dailyStatus: null, dailyError: '', dailyData: dailyEnv,
    resSkeleton: false, resStatus: null, resError: '', resData: resEnv,
    loadSkeleton: false, loadStatus: null, loadError: '', loadData: loadItems,
    sharedAxis: { fromMs: 0, toMs: 120_000, intervalSeconds: 60 },
  })

  const overrides = {
    '@/components/chart/PixelChart.vue': { default: StubChart },
    '@/components/chart/PixelAvailability.vue': { default: StubAvail },
  }
  const Avail = await loadSfc('components/history/AvailabilitySection.vue', overrides)
  const Traffic = await loadSfc('components/history/TrafficHistorySection.vue', overrides)
  const Resources = await loadSfc('components/history/ResourceHistorySection.vue', overrides)
  const app = renderer.createApp({ render: () => Vue.h('div', [
    Vue.h(Avail, { data: state.availData, skeleton: state.availSkeleton, status: state.availStatus, error: state.availError, days: 30 }),
    Vue.h(Traffic, {
      trafficData: state.trafficData, trafficSkeleton: state.trafficSkeleton, trafficStatus: state.trafficStatus, trafficError: state.trafficError,
      dailyData: state.dailyData, dailySkeleton: state.dailySkeleton, dailyStatus: state.dailyStatus, dailyError: state.dailyError,
      trafficHours: 6, dailyHours: 168, trafficMode: 'step', dailyMode: 'bar', timezoneOffsetMs: 0,
    }),
    Vue.h(Resources, {
      hours: 1, sharedAxis: state.sharedAxis, resData: state.resData, resSkeleton: state.resSkeleton, resStatus: state.resStatus, resError: state.resError,
      hasLoadWindows: true, loadData: state.loadData, loadSkeleton: state.loadSkeleton, loadStatus: state.loadStatus, loadError: state.loadError,
      syncTime: null, connSplit: false,
    }),
  ]) })
  app.config.warnHandler = msg => assert.fail(msg)
  app.mount(root)
  try {
    // Idle: zero pixel squares, zero skeletons, 9 PixelCharts mounted (traffic, daily, cpu, mem, disk, load, net, conn, tasks).
    assert.equal(all(root).filter(el => hasClass(el, 'status-square')).length, 0)
    assert.equal(all(root).filter(el => hasClass(el, 'skeleton')).length, 0)
    assert.equal(chartMounts, 9)

    // Silent refresh of resources (6 panels) and warning on load (1 panel) + availability + traffic.
    state.resStatus = 'loading'
    state.loadStatus = 'warning'
    state.availStatus = 'loading'
    state.dailyStatus = 'warning'
    await nextTick()
    const squares = all(root).filter(el => hasClass(el, 'status-square'))
    assert.equal(squares.filter(el => el.props['data-status'] === 'loading').length, 7, '6 resource panels + availability')
    assert.equal(squares.filter(el => el.props['data-status'] === 'warning').length, 2, 'load + daily traffic')
    assert.equal(chartUnmounts, 0, 'silent refresh never unmounts charts')
    assert.equal(all(root).filter(el => hasClass(el, 'skeleton')).length, 0)

    // A newer sibling axis completely clips resource/load data: keep their seven empty plots mounted.
    seen.length = 0
    state.sharedAxis = { fromMs: 600_000, toMs: 720_000, intervalSeconds: 60 }
    await nextTick()
    assert.equal(chartUnmounts, 0)
    assert.equal(seen.length, 7)
    assert.ok(seen.every(chart => chart.from === 600_000 && chart.to === 720_000))
    assert.ok(seen.every(chart => JSON.stringify(chart.times) === JSON.stringify([600_000, 660_000])))

    // Manual reload shows skeletons and hides pixel squares.
    state.resSkeleton = true
    state.resStatus = null
    state.availSkeleton = true
    state.availStatus = null
    await nextTick()
    assert.ok(all(root).filter(el => hasClass(el, 'skeleton')).length >= 5)

    // First-load error shows the original error text verbatim.
    state.resSkeleton = false
    state.resData = null
    state.resError = '历史存储未启用、暂不可用或读取超时（HTTP 503）'
    await nextTick()
    assert.ok(all(root).some(el => el.text.includes('HTTP 503')))
  }
  finally { app.unmount() }
})

test('NodeView and ProbeHistorySection remove global failure banner, PING title dot, and inline loading text', () => {
  const nodeView = fs.readFileSync(new URL('../src/views/NodeView.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(nodeView, /部分历史刷新失败/)
  assert.doesNotMatch(nodeView, /staleHistoryErrors/)
  assert.doesNotMatch(nodeView, /stale-hint/)
  assert.match(nodeView, /LOADING…/, 'pre-commit shared range bar loading label is preserved for non-silent loads')

  const probeSection = fs.readFileSync(new URL('../src/components/history/ProbeHistorySection.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(probeSection, /加载中…/)
  assert.doesNotMatch(probeSection, /ProbeRefreshDot/)
  assert.doesNotMatch(probeSection, /lossStatus/)
  assert.equal(fs.existsSync(new URL('../src/components/history/ProbeRefreshDot.vue', import.meta.url)), false)
  assert.equal(fs.existsSync(new URL('../src/presentation/probeHistoryStatus.ts', import.meta.url)), false)
})

test('rewritten history refresh leaves no tooltips, refreshError plumbing or old-commit helpers behind', () => {
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|vue)$/.test(entry.name)) files.push(full)
    }
  }
  walk(new URL('../src/', import.meta.url))
  const source = files.map(f => fs.readFileSync(f, 'utf8')).join('\n')
  assert.doesNotMatch(source, /refreshError|ProbeRefreshDot|probeHistoryStatus|部分历史刷新失败|显示上次结果|refresh-dot/)

  const dot = fs.readFileSync(new URL('../src/components/history/HistoryStatusDot.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(dot, /title=|tabindex|cursor:\s*help/)
  // Shared request types live in the leaf `types` layer instead of a sibling composable.
  assert.match(fs.readFileSync(new URL('../src/types/history.ts', import.meta.url), 'utf8'), /HistoryLoadOptions[\s\S]*ProbeRequestState/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import * as Vue from 'vue'
import { useProbeHistory } from '../src/composables/useProbeHistory.ts'
import { buildMergedProbes } from '../src/presentation/historyCharts.ts'
import { historyStatusLabel } from '../src/presentation/historyStatus.ts'
import { BlingApiError } from '../src/services/errors.ts'
import { loadSfc, makeHost } from './sfc.mjs'

const { effectScope, nextTick, ref } = Vue
const unavailable = () => new BlingApiError(503, 'storage_unavailable')

function envelope(target, from = 0, latency = 20, empty = false) {
  return {
    data: {
      node_key: 'node-a', target_name: target, interval_seconds: 60,
      points: empty ? [] : [0, 60_000, 120_000].map(offset => ({
        at_ms: from + offset, latency_ms: latency, min_latency_ms: latency, max_latency_ms: latency,
        latency_variance_ms2: 0, packet_loss_percent: latency === null ? 100 : 0,
      })),
    },
    meta: { from_ms: from, to_ms: from + 180_000, generated_at_ms: from + 180_000 },
  }
}

function harness(t, targets = ['CF', 'GOOGLE'], preview = targets.length) {
  const calls = []
  const client = {
    probe: (id, target, from, to, resolution, signal) => new Promise((resolve, reject) => {
      calls.push({ id, target, from, to, resolution, signal, resolve, reject })
    }),
  }
  const nodeId = ref('node-a')
  const hours = ref(1)
  const allTargets = ref(targets)
  const sharedAxis = ref(undefined)
  const scope = effectScope()
  const probes = scope.run(() => useProbeHistory(client, nodeId, hours, allTargets, ref(preview)))
  const view = () => buildMergedProbes(
    probes.activeTargets.value,
    probes.results.value,
    probes.hidden.value,
    true,
    hours.value,
    probes.requests.value,
    sharedAxis.value,
  )
  t.after(() => { probes.abort(); scope.stop() })
  return { probes, calls, nodeId, hours, allTargets, sharedAxis, view }
}

test('silent probe refresh retains snapshot, settles per target, aligns failed lines, and hides dots when idle', async (t) => {
  const { probes, calls, view } = harness(t)
  const first = probes.load()
  assert.equal(view().showSkeleton, true)
  assert.equal(view().entries[0].legendStatus, null, 'legend never renders a pixel square beside a skeleton')
  assert.equal(view().entries[0].indicator, null, 'split card displays skeleton rather than a dot during initial load')
  assert.equal(probes.showLoading.value, true)
  const cf = envelope('CF')
  const google = envelope('GOOGLE')
  calls[0].resolve(cf)
  calls[1].resolve(google)
  await first
  const previous = probes.results.value
  assert.equal(view().showSkeleton, false)
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, null])
  assert.deepEqual(view().entries.map(e => e.indicator), [null, null])
  assert.equal(probes.initialLoading.value, false)
  assert.equal(probes.showLoading.value, false)
  probes.toggleTarget('GOOGLE')

  // Silent auto-refresh keeps data mounted and shows per-target loading dots (no skeleton).
  const refreshing = probes.load({ silent: true })
  assert.equal(probes.results.value, previous)
  assert.equal(probes.initialLoading.value, false)
  assert.equal(probes.showLoading.value, false)
  assert.equal(view().showSkeleton, false)
  assert.deepEqual(view().entries.map(e => e.legendStatus), ['loading', 'loading'])
  assert.deepEqual(view().entries.map(e => e.indicator), ['loading', 'loading'])
  assert.equal(probes.hidden.value.has('GOOGLE'), true)
  calls[2].resolve(envelope('CF', 60_000, 40))
  await Promise.resolve()
  assert.notEqual(probes.results.value, previous, 'fast target settles immediately without waiting for slow targets')
  assert.equal(view().fromMs, 60_000)
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, 'loading'])
  assert.deepEqual(view().entries.map(e => e.indicator), [null, 'loading'])
  calls[3].reject(unavailable())
  await refreshing
  assert.equal(probes.results.value.get('GOOGLE').env, google)
  assert.equal(view().fromMs, 60_000)
  assert.deepEqual(view().entries[1].values, [20, 20, null], 'retained points align by time, with a gap at the new end')
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, 'warning'])
  assert.deepEqual(view().entries.map(e => e.indicator), [null, 'warning'])

  // Entirely failed silent refresh leaves the snapshot untouched and shows warning on both lines.
  const afterPartial = probes.results.value
  const failed = probes.load({ silent: true })
  calls[4].reject(new BlingApiError(404, 'not_found'))
  calls[5].reject(unavailable())
  await failed
  assert.equal(probes.results.value, afterPartial)
  assert.equal(view().allError, '')
  assert.deepEqual(view().entries.map(e => e.legendStatus), ['warning', 'warning'])

  // Manual reload shows skeleton again without legend pixel squares, and still keeps retained data if it fails.
  const manual = probes.load()
  assert.equal(probes.showLoading.value, true)
  assert.equal(view().showSkeleton, true)
  assert.deepEqual(view().entries.map(e => e.skeleton), [true, true])
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, null])
  assert.deepEqual(view().entries.map(e => e.indicator), [null, null])
  calls[6].reject(unavailable())
  calls[7].reject(unavailable())
  await manual
  assert.equal(probes.results.value, afterPartial)
  assert.equal(view().showSkeleton, false)
  assert.deepEqual(view().entries.map(e => e.legendStatus), ['warning', 'warning'])

  // Recovery removes all pixel squares.
  const recover = probes.load({ silent: true })
  calls[8].resolve(envelope('CF', 120_000))
  calls[9].resolve(envelope('GOOGLE', 120_000))
  await recover
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, null])
  assert.deepEqual(view().entries.map(e => e.indicator), [null, null])
})

test('probes align to an external sharedAxis (e.g. newer resources) when all probes fail refresh', async (t) => {
  const { probes, calls, sharedAxis, view } = harness(t, ['CF'])
  const first = probes.load()
  const old = envelope('CF', 0, 25)
  old.data.points[0].at_ms = 59_999
  calls[0].resolve(old)
  await first

  const refresh = probes.load({ silent: true })
  calls[1].reject(unavailable())
  await refresh
  sharedAxis.value = { fromMs: 60_000, toMs: 240_000, intervalSeconds: 60 }
  assert.deepEqual(view().times, [60_000, 120_000, 180_000])
  assert.deepEqual(view().entries[0].values, [25, 25, null])
  assert.equal(view().entries[0].legendStatus, 'warning')
})

test('empty and all-loss snapshots retain their distinct semantics during silent refresh', async (t) => {
  const { probes, calls, view } = harness(t, ['CF'])
  const first = probes.load()
  calls[0].resolve(envelope('CF', 0, null))
  await first
  assert.deepEqual(view().lossSeries[0].values, [100, 100, 100])
  assert.deepEqual(view().latencySeries[0].values, [null, null, null])

  const refresh = probes.load({ silent: true })
  assert.equal(view().showSkeleton, false)
  calls[1].resolve(envelope('CF', 60_000, 20, true))
  await refresh
  assert.equal(view().entries[0].observed, 0)
  assert.equal(view().hasAnyChartData, false)

  const retry = probes.load({ silent: true })
  assert.equal(view().showSkeleton, false, 'an empty snapshot stays empty instead of flashing a skeleton')
  assert.equal(view().entries[0].legendStatus, 'loading')
  calls[2].reject(unavailable())
  await retry
  assert.equal(view().entries[0].observed, 0)
  assert.equal(view().entries[0].legendStatus, 'warning')
})

test('first-load errors preserve original error text and expanding loads new targets without blanking existing lines', async (t) => {
  const { probes, calls, view } = harness(t, ['CF', 'NEW'], 1)
  const first = probes.load()
  calls[0].reject(unavailable())
  await first
  assert.match(view().allError, /503/)
  assert.equal(view().entries[0].legendStatus, null)
  assert.equal(view().entries[0].indicator, null)

  // Manual retry on initial-load error shows skeleton.
  const retry = probes.load()
  assert.equal(view().allSkeleton, true)
  assert.equal(view().showSkeleton, true)
  calls[1].resolve(envelope('CF'))
  await retry
  assert.equal(view().allError, '')

  // Expanding appends NEW without resetting CF into a skeleton.
  probes.expanded.value = true
  const expanded = probes.load({ silent: true })
  assert.equal(view().showSkeleton, false)
  assert.equal(view().entries[0].status, 'ok')
  assert.equal(view().entries[0].skeleton, false)
  assert.equal(view().entries[0].legendStatus, 'loading')
  assert.equal(view().entries[0].indicator, 'loading')
  assert.equal(view().entries[1].status, 'loading')
  assert.equal(view().entries[1].skeleton, true)
  assert.equal(view().entries[1].legendStatus, 'loading')
  assert.equal(view().entries[1].indicator, null)
  calls[2].resolve(envelope('CF', 60_000))
  calls[3].reject(new BlingApiError(404, 'not_found'))
  await expanded
  assert.equal(view().entries[1].status, 'not_found')
  assert.equal(view().entries[1].legendStatus, null)
})

test('node and range changes invalidate synchronously; abort stops loading without wiping settled data', async (t) => {
  const { probes, calls, hours, nodeId, view } = harness(t, ['CF'])
  const first = probes.load()
  calls[0].resolve(envelope('CF'))
  await first

  const rangeRequest = probes.load({ silent: true })
  hours.value = 6
  assert.equal(probes.results.value.size, 0)
  assert.equal(calls[1].signal.aborted, true)
  calls[1].resolve(envelope('CF', 180_000))
  await rangeRequest
  assert.equal(probes.results.value.size, 0)

  const nodeRequest = probes.load()
  nodeId.value = 'node-b'
  const newNodeRequest = probes.load()
  calls[2].reject(unavailable())
  await nodeRequest
  assert.equal(probes.showLoading.value, true)
  calls[3].resolve(envelope('CF', 240_000))
  await newNodeRequest
  assert.equal(view().entries[0].legendStatus, null)

  const paused = probes.load({ silent: true })
  const snapshot = probes.results.value
  probes.abort()
  assert.equal(probes.showLoading.value, false)
  assert.equal(view().entries[0].legendStatus, null)
  calls[4].resolve(envelope('CF', 300_000))
  await paused
  assert.equal(probes.results.value, snapshot)

  probes.reset()
  assert.equal(probes.results.value.size, 0)
  assert.equal(probes.requests.value.size, 0)
})

test('settled 404 and error targets stay visible during silent refresh without flashing skeletons', async (t) => {
  const { probes, calls, view } = harness(t, ['NEW', 'BROKEN'])
  const first = probes.load()
  calls[0].reject(new BlingApiError(404, 'not_found'))
  calls[1].reject(unavailable())
  await first
  assert.deepEqual(view().entries.map(e => e.status), ['not_found', 'error'])
  assert.equal(view().showSkeleton, false)
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, null])

  const refresh = probes.load({ silent: true })
  assert.deepEqual(view().entries.map(e => e.status), ['not_found', 'error'])
  assert.equal(view().showSkeleton, false)
  assert.deepEqual(view().entries.map(e => e.legendStatus), ['loading', 'loading'])
  calls[2].resolve(envelope('NEW'))
  calls[3].reject(unavailable())
  await refresh
  assert.deepEqual(view().entries.map(e => e.status), ['ok', 'error'])
  assert.deepEqual(view().entries.map(e => e.legendStatus), [null, null])
})

test('settled 404 target stays not_found and shows warning square on non-404 silent refresh failure', async (t) => {
  const { probes, calls, view } = harness(t, ['NEW'])
  const first = probes.load()
  calls[0].reject(new BlingApiError(404, 'not_found'))
  await first
  assert.equal(view().entries[0].status, 'not_found')
  assert.equal(view().entries[0].legendStatus, null)

  // Repeated 404 is not a failure.
  const same404 = probes.load({ silent: true })
  calls[1].reject(new BlingApiError(404, 'not_found'))
  await same404
  assert.equal(view().entries[0].status, 'not_found')
  assert.equal(view().entries[0].legendStatus, null)

  // A 503 during silent refresh keeps `not_found` and flags it with a warning square.
  const transientErr = probes.load({ silent: true })
  calls[2].reject(unavailable())
  await transientErr
  assert.equal(view().entries[0].status, 'not_found')
  assert.equal(view().entries[0].legendStatus, 'warning')
})

test('soloTarget ignores non-ok targets and toggles cleanly even after all ok targets are hidden', async (t) => {
  const { probes, calls } = harness(t, ['CF', 'GOOGLE', 'MISSING', 'BROKEN'])
  const first = probes.load()
  calls[0].resolve(envelope('CF'))
  calls[1].resolve(envelope('GOOGLE'))
  calls[2].reject(new BlingApiError(404, 'not_found'))
  calls[3].reject(unavailable())
  await first

  // Hide all ok targets manually, then solo CF: only GOOGLE (the other ok target) is hidden.
  probes.toggleTarget('CF')
  probes.toggleTarget('GOOGLE')
  assert.deepEqual([...probes.hidden.value].sort(), ['CF', 'GOOGLE'])
  probes.soloTarget('CF')
  assert.deepEqual([...probes.hidden.value], ['GOOGLE'])

  // Double-clicking CF again shows all targets.
  probes.soloTarget('CF')
  assert.equal(probes.hidden.value.size, 0)
})

test('automatic reloads skip a foreground probe query; a changed range still supersedes it', async (t) => {
  const { probes, calls, hours, view } = harness(t)
  const first = probes.load()
  calls[0].resolve(envelope('CF'))
  calls[1].resolve(envelope('GOOGLE'))
  await first
  const manual = probes.load()
  await probes.load({ silent: true })
  assert.equal(calls.length, 4)
  assert.equal(calls[2].signal.aborted, false)
  assert.equal(calls[3].signal.aborted, false)
  assert.equal(view().showSkeleton, true)

  hours.value = 6
  const changed = probes.load({ silent: true })
  assert.equal(calls.length, 6)
  assert.equal(calls[2].signal.aborted, true)
  calls[2].resolve(envelope('CF', 60_000))
  calls[3].reject(unavailable())
  await manual
  assert.equal(probes.results.value.get('CF').status, 'loading')
  calls[4].resolve(envelope('CF', 120_000))
  calls[5].resolve(envelope('GOOGLE', 120_000))
  await changed
  assert.equal(probes.results.value.get('CF').env.meta.from_ms, 120_000)
})

test('failed silent refresh never reports details: retained lines only expose a warning status', async (t) => {
  const { probes, calls, view } = harness(t, ['CF'])
  const first = probes.load()
  calls[0].resolve(envelope('CF'))
  await first
  const failed = probes.load({ silent: true })
  calls[1].reject(unavailable())
  await failed
  const [entry] = view().entries
  assert.equal(entry.status, 'ok')
  assert.equal(entry.error, '')
  assert.equal(entry.legendStatus, 'warning')
  assert.equal(view().allError, '')
  assert.equal(historyStatusLabel(entry.legendStatus), '刷新失败')
})

test('merged and split templates put pixel squares per target (not on PING title), keep charts mounted on silent refresh, and show skeletons on manual reload', async (t) => {
  const { probes, calls, hours, sharedAxis } = harness(t)
  const { renderer, root, walk } = makeHost()
  let mounts = 0
  let unmounts = 0
  const seen = []
  const Chart = {
    props: ['times', 'domainFrom', 'domainTo'],
    setup(props) {
      Vue.onMounted(() => { mounts++ })
      Vue.onBeforeUnmount(() => { unmounts++ })
      return () => {
        seen.push({ times: [...props.times], from: props.domainFrom, to: props.domainTo })
        return Vue.h('canvas')
      }
    },
  }
  const Section = await loadSfc('components/history/ProbeHistorySection.vue', {
    '@/components/chart/PixelChart.vue': { default: Chart },
  })
  const mode = ref('merged')
  const component = {
    render: () => Vue.h(Section, {
      hours: hours.value, sharedAxis: sharedAxis.value,
      totalTargets: probes.activeTargets.value.length, previewLimit: 2,
      activeTargets: probes.activeTargets.value, results: probes.results.value, requests: probes.requests.value,
      hidden: probes.hidden.value, expanded: probes.expanded.value, syncTime: null, showBand: true, view: mode.value,
      onToggle: probes.toggleTarget, onSolo: probes.soloTarget, onShowAll: probes.showAllTargets,
    }),
  }
  const app = renderer.createApp(component)
  app.config.warnHandler = message => assert.fail(message)
  app.mount(root)
  const dots = () => walk(root).filter(el => el.props.class === 'status-square')
  const pingTitle = () => walk(root).find(el => el.props.class === 'ping-title')
  const hasSkeleton = () => walk(root).some(el => String(el.props.class ?? '').includes('skeleton'))
  try {
    // Initial load shows a skeleton and no pixel squares or inline loading text.
    const first = probes.load()
    await nextTick()
    assert.equal(mounts, 0)
    assert.equal(hasSkeleton(), true)
    assert.equal(walk(pingTitle()).filter(el => el.props.class === 'status-square').length, 0)
    assert.deepEqual(dots().map(d => d.props['data-status']), [])
    assert.ok(walk(root).every(el => !el.text.includes('加载中')))
    calls[0].resolve(envelope('CF'))
    calls[1].resolve(envelope('GOOGLE'))
    await first
    await nextTick()
    assert.equal(mounts, 2)
    assert.equal(dots().length, 0, 'no pixel squares when idle')

    // Two hidden targets: double-clicking CF must reveal only CF, rather than showing all targets.
    let buttons = walk(root).filter(el => el.props.class?.includes?.('probe-btn'))
    buttons[0].props.onClick()
    buttons[1].props.onClick()
    await nextTick()
    buttons = walk(root).filter(el => el.props.class?.includes?.('probe-btn'))
    buttons[0].props.onDblclick({ preventDefault() {} })
    await nextTick()
    assert.deepEqual([...probes.hidden.value], ['GOOGLE'])
    probes.showAllTargets()
    await nextTick()

    // Silent refresh keeps charts mounted and shows two legend squares, with none on PING/LOSS titles.
    const refresh = probes.load({ silent: true })
    await nextTick()
    assert.equal(unmounts, 0)
    assert.equal(hasSkeleton(), false)
    assert.equal(walk(pingTitle()).filter(el => el.props.class === 'status-square').length, 0)
    assert.deepEqual(dots().map(d => d.props['data-status']), ['loading', 'loading'])
    assert.ok(dots().every(d => walk(d).length === 2), 'each square has only a wrapper and an inner block')
    assert.ok(dots().every(d => d.props.title === undefined && d.props.tabindex === undefined))
    calls[2].resolve(envelope('CF', 60_000))
    await Promise.resolve()
    await nextTick()
    assert.deepEqual(dots().map(d => d.props['data-status']), ['loading'], 'fast target clears its loading square immediately while GOOGLE stays loading')
    calls[3].reject(unavailable())
    await refresh
    await nextTick()
    assert.equal(unmounts, 0)
    // Only the GOOGLE legend item shows a warning square.
    assert.deepEqual(dots().map(d => d.props['data-status']), ['warning'])

    // Manual reload shows a skeleton, hides LOSS and removes all legend squares.
    const manual = probes.load()
    await nextTick()
    assert.equal(hasSkeleton(), true)
    assert.equal(walk(pingTitle()).filter(el => el.props.class === 'status-square').length, 0)
    assert.deepEqual(dots().map(d => d.props['data-status']), [])
    calls[4].resolve(envelope('CF', 120_000))
    calls[5].resolve(envelope('GOOGLE', 120_000))
    await manual
    await nextTick()
    assert.equal(dots().length, 0)

    // Split mode: silent refresh shows 2 per-card squares without unmounting; idle removes them.
    mode.value = 'split'
    await nextTick()
    const unmountsBeforeSplit = unmounts
    const splitRefresh = probes.load({ silent: true })
    await nextTick()
    assert.equal(unmounts, unmountsBeforeSplit)
    assert.equal(walk(pingTitle()).filter(el => el.props.class === 'status-square').length, 0)
    assert.deepEqual(dots().map(d => d.props['data-status']), ['loading', 'loading'])
    calls[6].resolve(envelope('CF', 180_000))
    calls[7].reject(unavailable())
    await splitRefresh
    await nextTick()
    assert.deepEqual(dots().map(d => d.props['data-status']), ['warning'])

    // Split mode manual reload shows skeletons and removes dots from card headers.
    const splitManual = probes.load()
    await nextTick()
    assert.equal(hasSkeleton(), true)
    assert.equal(dots().length, 0)
    calls[8].resolve(envelope('CF', 240_000))
    calls[9].resolve(envelope('GOOGLE', 240_000))
    await splitManual
    await nextTick()
    assert.equal(dots().length, 0)

    const unmountsBeforeClip = unmounts
    seen.length = 0
    sharedAxis.value = { fromMs: 600_000, toMs: 780_000, intervalSeconds: 60 }
    await nextTick()
    assert.equal(unmounts, unmountsBeforeClip, 'clipping all old samples keeps the split plots mounted')
    assert.equal(seen.length, 4)
    assert.ok(seen.every(chart => chart.from === 600_000 && chart.to === 780_000))
    assert.ok(seen.every(chart => JSON.stringify(chart.times) === JSON.stringify([600_000, 660_000, 720_000])))
  }
  finally { app.unmount() }
})

test('all-error merged and split views retain original text and show each automatic retry state', async (t) => {
  const { probes, calls, hours } = harness(t)
  const { renderer, root, walk, hasClass } = makeHost()
  const Section = await loadSfc('components/history/ProbeHistorySection.vue', {
    '@/components/chart/PixelChart.vue': { default: { render: () => Vue.h('canvas') } },
  })
  const mode = ref('merged')
  const app = renderer.createApp({ render: () => Vue.h(Section, {
    hours: hours.value, totalTargets: 2, previewLimit: 2,
    activeTargets: probes.activeTargets.value, results: probes.results.value, requests: probes.requests.value,
    hidden: probes.hidden.value, expanded: false, syncTime: null, showBand: true, view: mode.value,
  }) })
  app.config.warnHandler = message => assert.fail(message)
  app.mount(root)
  const states = () => walk(root).filter(el => hasClass(el, 'status-square')).map(el => el.props['data-status'])
  const errorMessages = () => walk(root).filter(el => el.type === 'p' && hasClass(el, 'err'))
  try {
    const first = probes.load()
    calls[0].reject(unavailable())
    calls[1].reject(unavailable())
    await first
    await nextTick()
    assert.equal(errorMessages().length, 1, 'preserve the original shared error text without duplicates')
    assert.match(errorMessages()[0].text, /503/)
    assert.deepEqual(states(), [])
    assert.equal(walk(root).filter(el => hasClass(el, 'probe-btn')).length, 2)
    assert.ok(!walk(root).some(el => el.text.includes('暂无探测延迟采样')))

    for (const view of ['merged', 'split']) {
      mode.value = view
      const retry = probes.load({ silent: true })
      const index = calls.length - 2
      await nextTick()
      assert.deepEqual(states(), ['loading', 'loading'])
      assert.equal(walk(root).filter(el => hasClass(el, 'skeleton')).length, 0)
      assert.equal(errorMessages().length, 1)
      calls[index].reject(unavailable())
      await Promise.resolve()
      await nextTick()
      assert.deepEqual(states(), ['loading'], 'fast failing target settles its retry indicator while the slow target keeps loading')
      calls[index + 1].reject(unavailable())
      await retry
      await nextTick()
      assert.deepEqual(states(), [], 'initial error text reports the failure without a duplicate square')
      assert.equal(errorMessages().length, 1)
      const title = walk(root).find(el => hasClass(el, 'ping-title'))
      assert.equal(walk(title).filter(el => hasClass(el, 'status-square')).length, 0)
    }

    const manual = probes.load()
    await nextTick()
    assert.equal(walk(root).filter(el => hasClass(el, 'skeleton')).length, 2)
    assert.deepEqual(states(), [])
    assert.equal(errorMessages().length, 0)
    calls.at(-2).reject(unavailable())
    calls.at(-1).reject(unavailable())
    await manual
    await nextTick()
    assert.equal(errorMessages().length, 1)

    const recover = probes.load({ silent: true })
    calls.at(-2).resolve(envelope('CF'))
    calls.at(-1).resolve(envelope('GOOGLE'))
    await recover
    await nextTick()
    assert.deepEqual(states(), [])
    assert.equal(errorMessages().length, 0)
  }
  finally { app.unmount() }
})

test('PixelChart keeps the inspected timestamp across refreshes and drops direct-hover flag when shifted out of domain', async () => {
  const PixelChart = await loadSfc('components/chart/PixelChart.vue', {
    '@/chart/renderer': { drawPixelChart() {} },
    '@/platform/observers': { observeResize: () => () => {}, observeRootClass: () => () => {} },
  })
  const { renderer, root, walk } = makeHost()
  const times = ref([0, 60_000, 120_000])
  const syncTime = ref(null)
  const formatTime = ms => `timestamp:${ms}`
  const app = renderer.createApp({
    render: () => Vue.h(PixelChart, {
      times: times.value, series: [{ name: 'PING', values: [10, 20, 30], color: '--green' }],
      top: 50, format: String, xFormat: formatTime, syncTime: syncTime.value,
      'onUpdate:syncTime': value => { syncTime.value = value },
    }),
  })
  app.config.warnHandler = message => assert.fail(message)
  app.mount(root)
  try {
    const plot = walk(root).find(el => el.props.class === 'plot')
    plot.props.onKeydown({ key: 'ArrowRight', preventDefault() {} })
    await nextTick()
    assert.equal(syncTime.value, 60_000)
    times.value = [60_000, 120_000, 180_000]
    await nextTick()
    assert.ok(walk(root).some(el => el.text === 'timestamp:60000'))
    assert.ok(!walk(root).some(el => el.text === 'timestamp:120000'))
    // Shift past the hovered timestamp and hover a sibling at 180_000: only a linked cursor (no tooltip) renders.
    times.value = [120_000, 180_000, 240_000]
    syncTime.value = 180_000
    await nextTick()
    assert.ok(walk(root).some(el => String(el.props.class ?? '').includes('linked')))
    assert.ok(!walk(root).some(el => String(el.props.class ?? '').includes('tip')))
    plot.props.onKeydown({ key: 'Escape' })
    await nextTick()
    assert.equal(syncTime.value, null)
  }
  finally { app.unmount() }
})

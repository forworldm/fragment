import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createPinia, disposePinia, setActivePinia, storeToRefs } from 'pinia'
import { createRenderer, nextTick, ref } from 'vue'
import { useNodeHistory } from '../src/composables/useNodeHistory.ts'
import { DAY_MS, HISTORY_PREFERENCES_KEY, HISTORY_REFRESH_MS, HOUR_MS, LOCAL_CONFIG_KEY, THEME_STORAGE_KEY } from '../src/config/constants.ts'
import { AVAILABILITY_RANGES, DAILY_TRAFFIC_RANGES, RESOURCE_RANGES, TRAFFIC_RANGES } from '../src/config/history.ts'
import { pickValidHistoryPreferences, resolveHistoryPreferences } from '../src/config/historyPreferences.ts'
import { configDefaults } from '../src/config/schema.ts'
import { useConfigStore } from '../src/stores/config.ts'
import { useHistoryPreferencesStore } from '../src/stores/historyPreferences.ts'

function replaceGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  })
}

function memoryStorage(t, seed = {}) {
  const values = new Map(Object.entries(seed))
  const reads = []
  const writes = []
  const removals = []
  replaceGlobal(t, 'localStorage', {
    getItem(key) { reads.push(key); return values.get(key) ?? null },
    setItem(key, value) { writes.push(key); values.set(key, value) },
    removeItem(key) { removals.push(key); values.delete(key) },
  })
  return { values, reads, writes, removals }
}

const saved = preferences => JSON.stringify({ version: 1, preferences })
const defaultPreferences = () => resolveHistoryPreferences({}, configDefaults)

function freshStore(t) {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  return useHistoryPreferencesStore(pinia)
}

test('history preference validation rejects foreign values and preserves valid own fields', () => {
  const valid = {
    section: 'probes', trafficMode: 'cum', dailyMode: 'step', connSplit: false,
    probeView: 'split', showProbeBand: false, resHours: 24, trafficHours: 72, dailyHours: 2160, availDays: 60,
  }
  assert.deepEqual(pickValidHistoryPreferences({ ...valid, unexpected: true }), valid)
  for (const raw of [null, [], true, 1, 'step', Object.create(valid)]) {
    assert.deepEqual(pickValidHistoryPreferences(raw), {})
  }
  assert.deepEqual(pickValidHistoryPreferences({
    section: 'other', trafficMode: 'line', dailyMode: 'stacked', connSplit: 'false',
    probeView: true, showProbeBand: 0, resHours: 72, trafficHours: 168, dailyHours: 24, availDays: 365,
  }), {})
  for (const invalid of ['24', NaN, Infinity, -1, 0, 1.5]) {
    assert.deepEqual(pickValidHistoryPreferences({ resHours: invalid }), {})
  }
  for (const [key, values] of [
    ['resHours', RESOURCE_RANGES.map(r => r.hours)],
    ['trafficHours', TRAFFIC_RANGES.map(r => r.hours)],
    ['dailyHours', DAILY_TRAFFIC_RANGES.map(r => r.hours)],
    ['availDays', AVAILABILITY_RANGES.map(r => r.days)],
  ]) {
    for (const value of values) assert.deepEqual(pickValidHistoryPreferences({ [key]: value }), { [key]: value })
  }
  assert.deepEqual(resolveHistoryPreferences({ resHours: 72, showProbeBand: false }, {
    defaultRange: 'invalid', defaultTrafficRange: 'invalid', defaultDailyTrafficRange: 'invalid', defaultAvailabilityDays: 0,
  }), { ...defaultPreferences(), showProbeBand: false })
})

test('writable computed refs and setPreference share validation and skip unchanged values', (t) => {
  const storage = memoryStorage(t)
  const prefs = freshStore(t)
  const fields = storeToRefs(prefs)
  prefs.init()
  assert.equal(storage.writes.length, 0)
  fields.trafficMode.value = 'step'
  prefs.setPreference('trafficMode', 'step')
  assert.equal(storage.writes.length, 0)

  fields.trafficMode.value = 'cum'
  assert.equal(storage.writes.length, 1)
  fields.trafficMode.value = 'cum'
  prefs.setPreference('trafficMode', 'cum')
  fields.trafficMode.value = 'invalid'
  prefs.setPreference('resHours', '24')
  prefs.setPreference('resHours', 72)
  prefs.setPreference('unknown', true)
  prefs.setPreference('__proto__', {})
  assert.equal(storage.writes.length, 1)
  assert.equal(prefs.trafficMode, 'cum')
  assert.equal(prefs.resHours, 6)

  fields.dailyMode.value = 'step'
  prefs.setPreference('probeView', 'split')
  assert.deepEqual(JSON.parse(storage.values.get(HISTORY_PREFERENCES_KEY)), {
    version: 1, preferences: { trafficMode: 'cum', dailyMode: 'step', probeView: 'split' },
  })
  fields.trafficMode.value = 'step'
  assert.equal(JSON.parse(storage.values.get(HISTORY_PREFERENCES_KEY)).preferences.trafficMode, 'step')
  prefs.init()
  assert.equal(storage.reads.length, 1)
  assert.equal(prefs.probeView, 'split')
})

test('all ten choices restore in a new Pinia instance, including false flags', (t) => {
  const storage = memoryStorage(t)
  const first = freshStore(t)
  first.init()
  const choices = {
    section: 'probes', trafficMode: 'cum', dailyMode: 'step', connSplit: false,
    probeView: 'split', showProbeBand: false, resHours: 168, trafficHours: 72, dailyHours: 2160, availDays: 60,
  }
  // Returning to the default is still an explicit choice after a real change.
  first.connSplit = true
  for (const [key, value] of Object.entries(choices)) first.setPreference(key, value)
  const second = freshStore(t)
  second.init()
  for (const [key, value] of Object.entries(choices)) assert.equal(second[key], value, key)
  assert.equal(second.hasOverrides, true)
  const writes = storage.writes.length
  second.init()
  assert.equal(storage.writes.length, writes)
  assert.equal(storage.reads.length, 2)
  assert.equal(first.probeView, 'split')
})

test('effective configuration remains the fallback until a range is explicitly chosen', (t) => {
  const storage = memoryStorage(t, { [THEME_STORAGE_KEY]: 'dark' })
  const prefs = freshStore(t)
  const config = useConfigStore()
  prefs.init()
  config.saveLocalOverrides({ defaultRange: '24', defaultTrafficRange: '6', defaultDailyTrafficRange: '168', defaultAvailabilityDays: 14 })
  assert.deepEqual([prefs.resHours, prefs.trafficHours, prefs.dailyHours, prefs.availDays], [24, 6, 168, 14])
  assert.equal(storage.values.has(HISTORY_PREFERENCES_KEY), false)
  prefs.resHours = 168
  config.saveLocalOverrides({ defaultRange: '1', defaultTrafficRange: '72' })
  assert.equal(prefs.resHours, 168)
  assert.equal(prefs.trafficHours, 72)
  const localConfig = storage.values.get(LOCAL_CONFIG_KEY)
  prefs.reset()
  assert.deepEqual([prefs.resHours, prefs.trafficHours, prefs.dailyHours, prefs.availDays], [1, 72, 720, 30])
  assert.equal(prefs.hasOverrides, false)
  assert.equal(storage.values.has(HISTORY_PREFERENCES_KEY), false)
  assert.equal(storage.values.get(LOCAL_CONFIG_KEY), localConfig)
  assert.equal(storage.values.get(THEME_STORAGE_KEY), 'dark')
  prefs.init()
  assert.equal(storage.reads.filter(k => k === HISTORY_PREFERENCES_KEY).length, 1)
})

test('bad JSON, unsupported versions and invalid fields never overwrite storage during init', (t) => {
  const storage = memoryStorage(t)
  for (const raw of ['{', 'null', '[]', 'true', '1', '"x"', '{"preferences":{}}',
    '{"version":2,"preferences":{"trafficMode":"cum"}}', saved(null), saved([])]) {
    storage.values.set(HISTORY_PREFERENCES_KEY, raw)
    const prefs = freshStore(t)
    prefs.init()
    assert.equal(prefs.trafficMode, 'step')
    assert.equal(prefs.hasOverrides, false)
    assert.equal(storage.values.get(HISTORY_PREFERENCES_KEY), raw)
  }
  storage.values.set(HISTORY_PREFERENCES_KEY, saved({
    trafficMode: 'cum', showProbeBand: false, connSplit: false, resHours: '24', dailyMode: 'invalid', unknown: 1,
  }))
  const prefs = freshStore(t)
  prefs.init()
  assert.equal(prefs.trafficMode, 'cum')
  assert.equal(prefs.showProbeBand, false)
  assert.equal(prefs.connSplit, false)
  assert.equal(prefs.resHours, 6)
  assert.equal(prefs.dailyMode, 'bar')
  assert.equal(storage.writes.length, 0)
})

test('missing or throwing storage preserves current-session updates and reset', (t) => {
  for (const storage of [undefined, {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
    removeItem() { throw new Error('blocked') },
  }]) {
    replaceGlobal(t, 'localStorage', storage)
    const prefs = freshStore(t)
    prefs.init()
    prefs.trafficMode = 'cum'
    assert.equal(prefs.trafficMode, 'cum')
    assert.equal(prefs.hasOverrides, true)
    prefs.reset()
    prefs.init()
    assert.equal(prefs.trafficMode, 'step')
    assert.equal(prefs.hasOverrides, false)
  }
})

const renderer = createRenderer({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  insert() {}, remove() {}, patchProp() {}, setText() {}, setElementText() {},
  parentNode: () => null, nextSibling: () => null,
})

async function settleRequests() {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

test('restored ranges load once, display choices do not refetch, and lifecycle cleanup remains intact', async (t) => {
  const storage = memoryStorage(t, { [HISTORY_PREFERENCES_KEY]: saved({
    resHours: 168, trafficHours: 72, dailyHours: 2160, availDays: 60,
  }) })
  const timers = new Map()
  const listeners = new Map()
  const document = {
    hidden: false,
    addEventListener: (event, handler) => listeners.set(event, handler),
    removeEventListener: event => listeners.delete(event),
  }
  replaceGlobal(t, 'document', document)
  replaceGlobal(t, 'setInterval', (callback, delay) => { const timer = {}; timers.set(timer, { callback, delay }); return timer })
  replaceGlobal(t, 'clearInterval', timer => timers.delete(timer))
  const calls = []
  replaceGlobal(t, 'fetch', async (input, options) => {
    const url = new URL(input, 'https://example.test')
    calls.push({ url, signal: options.signal })
    const params = url.searchParams
    return new Response(JSON.stringify({
      data: { points: [], interval_seconds: Number(params.get('resolution_s') ?? 180) },
      meta: { from_ms: Number(params.get('from_ms')), to_ms: Number(params.get('to_ms')) },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const nodeId = ref('node-a')
  let prefs, history
  const app = renderer.createApp({
    setup() {
      prefs = useHistoryPreferencesStore()
      prefs.init()
      const { resHours, trafficHours, dailyHours, availDays } = storeToRefs(prefs)
      history = useNodeHistory({
        nodeId, loadPeriods: ref([60_000]), allTargets: ref(['CF']), probePreviewLimit: ref(1),
        ranges: { resHours, trafficHours, dailyHours, availDays },
      })
      assert.equal('resHours' in history, false, 'range state stays owned by the caller')
      return () => null
    },
  })
  app.use(pinia)
  let mounted = false
  try {
    app.mount({})
    mounted = true
    await settleRequests()
    assert.equal(calls.length, 6, 'one request per endpoint, without a default-range pass')
    assert.deepEqual([...timers.values()].map(timer => timer.delay), [HISTORY_REFRESH_MS])
    const expectedSpans = {
      availability: 60 * DAY_MS, traffic: 72 * HOUR_MS, 'traffic/days': 2160 * HOUR_MS,
      resources: 168 * HOUR_MS, load: 168 * HOUR_MS, 'probes/CF': 168 * HOUR_MS,
    }
    for (const { url } of calls) {
      const endpoint = url.pathname.split('/history/')[1]
      assert.equal(Number(url.searchParams.get('to_ms')) - Number(url.searchParams.get('from_ms')), expectedSpans[endpoint])
      if (['resources', 'load', 'probes/CF'].includes(endpoint)) assert.equal(url.searchParams.get('resolution_s'), '3600')
      else assert.equal(url.searchParams.has('resolution_s'), false)
    }
    assert.equal(storage.writes.length, 0)

    Object.assign(prefs, { section: 'probes', trafficMode: 'cum', dailyMode: 'step', connSplit: true, probeView: 'split', showProbeBand: false })
    await settleRequests()
    assert.equal(calls.length, 6, 'display-only choices must not reload history')
    const writes = storage.writes.length
    history.syncTime.value = Date.now()
    history.probes.toggleTarget('CF')
    history.probes.expanded.value = true
    await settleRequests()
    assert.equal(storage.writes.length, writes, 'transient interaction is not persisted')
    assert.equal(calls.length, 6)

    prefs.resHours = 24
    await settleRequests()
    assert.equal(calls.length, 9, 'only resources, load and probes share the changed range')
    for (const { url } of calls.slice(6)) {
      assert.equal(Number(url.searchParams.get('to_ms')) - Number(url.searchParams.get('from_ms')), 24 * HOUR_MS)
      assert.equal(url.searchParams.get('resolution_s'), '60')
    }
    nodeId.value = 'node-b'
    await settleRequests()
    assert.equal(calls.length, 15)
    assert.ok(calls.slice(0, 9).every(call => call.signal.aborted))
    assert.ok(calls.slice(9).every(call => call.url.pathname.includes('/node-b/')))
    assert.equal(history.syncTime.value, null)
    assert.equal(history.probes.hidden.value.size, 0)
    assert.equal(history.probes.expanded.value, false)
    assert.equal(prefs.probeView, 'split')
    assert.equal(prefs.resHours, 24)
    const writesAfterRange = storage.writes.length

    document.hidden = true
    listeners.get('visibilitychange')()
    assert.ok(calls.every(call => call.signal.aborted))
    const timer = [...timers.values()][0]
    timer.callback()
    await settleRequests()
    assert.equal(calls.length, 15)
    document.hidden = false
    listeners.get('visibilitychange')()
    await settleRequests()
    assert.equal(calls.length, 21)
    timer.callback()
    await settleRequests()
    assert.equal(calls.length, 27)
    assert.equal(storage.writes.length, writesAfterRange)

    app.unmount()
    mounted = false
    assert.equal(timers.size, 0)
    assert.equal(listeners.size, 0)
    assert.ok(calls.every(call => call.signal.aborted))
  }
  finally {
    if (mounted) app.unmount()
  }
})

test('enumerated choices have one source of truth shared by types and validators', async () => {
  const { HISTORY_SECTION_TABS, PROBE_HISTORY_VIEWS, TRAFFIC_CHART_MODES } = await import('../src/config/historyPreferences.ts')
  for (const value of HISTORY_SECTION_TABS) assert.deepEqual(pickValidHistoryPreferences({ section: value }), { section: value })
  for (const value of TRAFFIC_CHART_MODES) {
    assert.deepEqual(pickValidHistoryPreferences({ trafficMode: value, dailyMode: value }), { trafficMode: value, dailyMode: value })
  }
  for (const value of PROBE_HISTORY_VIEWS) assert.deepEqual(pickValidHistoryPreferences({ probeView: value }), { probeView: value })
})

test('bootstrap restores history preferences; views never initialize stores themselves', () => {
  const bootstrap = fs.readFileSync(new URL('../src/app/bootstrap.ts', import.meta.url), 'utf8')
  const nodeView = fs.readFileSync(new URL('../src/views/NodeView.vue', import.meta.url), 'utf8')
  assert.match(bootstrap, /historyPreferences\.init\(\)/)
  assert.doesNotMatch(nodeView, /\.init\(\)/)
})

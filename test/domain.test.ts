import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DAY, query, type Cycle, type Server, type History, type ResourcePoint } from '../src/contract/bling'
import { defaults } from '../src/contract/site'
import { groupOf, nameOf, reach, probes, stats, uptime, watch, percent, sortBy } from '../src/domain/signal'
import { periodAt, quota, since, charged, renewals } from '../src/domain/billing'
import { ledger, valuation } from '../src/domain/ledger'
import { daySum, heartbeat, probePeriod, runs } from '../src/domain/timeline'
import { historyUrl, snapshot } from '../src/io/http'
import { buildRooms } from '../src/art/duty/layout'
import { lampTone, plantStage, activity, snackLevel } from '../src/art/home/facts'
import { chatScript, chatAt, INTERRUPTED } from '../src/art/paint/chat'
import { deskPose, awayCap, pickErrand } from '../src/art/paint/routine'
import { calendarAxis } from '../src/art/plot'
import { fitView, zoomedView, toScreen, zoomAt, panBy } from '../src/art/sky/camera'
import { characterOf, changeRole } from '../src/theatre/cast'
import { CHARACTERS } from '../src/theatre/characters'
import { log, observe } from '../src/theatre/events'
import { moodOf, trackOf } from '../src/theatre/behavior'
import { MOMENTS } from '../src/theatre/script'
import { Rates } from '../src/state/rates'

const fresh = (): Server => JSON.parse(readFileSync('test/sample.json', 'utf8')).servers[0]
test('M01: full snapshot identity, empty lists, invalid payload and route encoding', () => {
  const n = fresh(),
    m = { ...n, id: 'a%2Fb' }
  n.id = 'a/b'
  assert.equal(snapshot({ updated: 1, servers: [n, m] }).servers[1].id, 'a%2Fb')
  assert.deepEqual(snapshot({ updated: 0, servers: [] }).servers, [])
  for (const servers of [[n, n], [{ ...n, id: '' }], [{ ...n, id: null }]])
    assert.throws(() => snapshot({ servers, updated: 0 }))
  assert.match(historyUrl(query(n.id, 'probes', 1, '+ %2F/'), DAY), /a%2Fb\/history\/probes\/%2B%20%252F%2F\?/)
  assert.match(
    historyUrl(query(m.id, 'resources', 24), DAY),
    /a%252Fb\/history\/resources\?from_ms=0&to_ms=86400000&resolution_s=60$/,
  )
  assert.throws(() => historyUrl(query(n.id, 'probes', 1, ''), DAY))
})
test('M02: deployment config and defaults agree', () =>
  assert.deepEqual(JSON.parse(readFileSync('public/config.json', 'utf8')), defaults))
test('M03: card rate trace records only fresh reports and is pruned on removal', () => {
  const samples = new Rates(),
    n = fresh()
  samples.accept([n], 0)
  samples.accept([n], 30000)
  assert.equal(samples.read(n.id).length, 1)
  n.client_timestamp++
  samples.accept([n], 60001)
  assert.equal(samples.read(n.id).length, 2)
  n.client_timestamp++
  samples.accept([n], 900000)
  assert.equal(samples.read(n.id).length, 1)
  samples.accept([], 910000)
  assert.equal(samples.read(n.id).length, 0)
})
test('M03, M05: distinct IP stack outcomes, CPU/memory, uptime, groups and names', () => {
  const n = fresh(),
    ip = n.status.network.ip_probe
  ip.ipv4.online = false
  assert.equal(reach(n), true)
  ip.ipv6.online = false
  assert.equal(reach(n), false)
  ip.ipv4.online = null
  assert.equal(reach(n), null)
  ip.ipv6.online = null
  assert.equal(reach(n), null)
  ip.ipv4.online = true
  assert.equal(reach(n), true)
  n.metadata.name = ''
  assert.equal(nameOf(n), n.id)
  assert.equal(groupOf(n), 'Singapore')
  n.metadata.tags = ['group:tokyo']
  assert.equal(groupOf(n), 'tokyo')
  assert.equal(uptime(n), (n.client_timestamp - n.host.platform.boot_time!) / 1000)
  n.host.platform.boot_time = null
  assert.equal(uptime(n), null)
  n.status.resources.memory.used_bytes = null
  assert.equal(percent(n, 'memory'), null)
  n.status.resources.swap.used_bytes = 0
  assert.equal(percent(n, 'swap'), 0)
  n.status.resources.cpu.total_pct = null
  const other = fresh()
  other.status.resources.cpu.total_pct = 0
  assert.equal(sortBy([n, other], 'cpu')[0], other)
})
test('M04: successful latency, variance and loss have independent denominators', () => {
  const n = fresh(),
    p = n.status.ping_probes[0]
  Object.assign(p, { ping_count: 10, loss_count: 2, latency_sum_ms: 200, latency_variance_ms2: 9 })
  assert.deepEqual(stats(p), { success: 8, latency: 25, loss: 20, deviation: 3 })
  p.loss_count = 10
  assert.equal(stats(p).latency, null)
  assert.equal(stats(p).loss, 100)
  assert.equal(lampTone(p), 'bad')
  p.ping_count = p.loss_count = 0
  assert.equal(stats(p).loss, null)
  assert.equal(lampTone(p), 'off')
  n.status.ping_probes = Array.from({ length: 7 }, (_, i) => ({ ...p, target: ' ' + i }))
  assert.deepEqual(
    probes(n).map((x) => x.target),
    [' 0', ' 1', ' 2'],
  )
  assert.equal(probes(n, true).length, 7)
})
test('M06: both counter directions, four charging modes, absent anchor, rollover and unmatched plan', () => {
  const n = fresh(),
    net = n.status.network
  net.traffic.total = { rx: 900, tx: 500 }
  net.snapshots.billing.monthly = { rx: 600, tx: 400 }
  net.snapshots.calendar.month = { rx: 50, tx: 50 }
  const plan = n.service_plan.traffic!
  plan.limit_bytes = 400
  assert.equal(quota(n).ratio, 100)
  const pair = { rx: 300, tx: 100 }
  assert.deepEqual(quota(n).flow, pair)
  assert.deepEqual(
    [charged(pair, 'sum'), charged(pair, 'max'), charged(pair, 'tx'), charged(pair, 'rx')],
    [400, 300, 100, 300],
  )
  assert.deepEqual(since({ rx: 0, tx: 10 }, { rx: 20, tx: null }), { rx: null, tx: null })
  net.traffic.total.tx = null
  assert.equal(quota(n).used, null)
  plan.accounting_mode = 'rx'
  assert.equal(quota(n).used, 300)
  net.traffic.total.tx = 500
  net.snapshots.billing.monthly = { rx: null, tx: null }
  assert.equal(quota(n).limit, null)
  assert.equal(quota(n).used, 1300)
  plan.cycle.period = 'quarterly'
  assert.equal(quota(n).ratio, null)
  assert.equal(snackLevel(n).used, null)
})
test('M07, M08: only allowed parameters, exact spans and arbitrary load windows', () => {
  const url = (q: ReturnType<typeof query>) =>
    new URL(historyUrl(q, 500 * DAY), 'https://example.org').searchParams
  for (const kind of ['traffic', 'traffic/days', 'availability'] as const) {
    const max = { traffic: 72, 'traffic/days': 8760, availability: 2160 }[kind]
    assert.equal(url(query('x', kind, max)).size, 2)
    assert.throws(() => url(query('x', kind, max + 1)))
  }
  const p = url(query('n', 'load', 1440, 111111))
  assert.equal(p.get('window_ms'), '111111')
  assert.equal(p.get('resolution_s'), '3600')
  assert.throws(() => url(query('n', 'load', 1441, 1)))
  assert.throws(() => url(query('n', 'load', 1, 0)))
  assert.deepEqual(
    daySum([
      { rx_mib: 0.2, tx_mib: 0.5 },
      { rx_mib: 1, tx_mib: 0 },
    ]),
    { rx: 1.2, tx: 0.5 },
  )
  assert.equal(daySum([]), null)
})
test('M07, M13: null, zero, missing, complete loss and raw history statistics', () => {
  const meta = { from_ms: 60000, to_ms: 300000, generated_at_ms: 310000 }
  const points = [
    {
      at_ms: 60000,
      latency_ms: 0,
      min_latency_ms: 0,
      max_latency_ms: 2,
      latency_variance_ms2: null,
      packet_loss_percent: 0,
    },
    {
      at_ms: 180000,
      latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      latency_variance_ms2: null,
      packet_loss_percent: 100,
    },
    {
      at_ms: 240000,
      latency_ms: 40,
      min_latency_ms: 4,
      max_latency_ms: 45,
      latency_variance_ms2: 1,
      packet_loss_percent: 20,
    },
  ]
  const p: History<'probes'> = {
    meta,
    data: { node_key: 'a', target_name: 'target', points, interval_seconds: 60 },
  }
  assert.deepEqual(
    runs(
      points.map((v) => [v.at_ms, v.latency_ms]),
      60000,
      meta,
    ),
    [[[60000, 0]], [[240000, 40]]],
  )
  assert.deepEqual(
    heartbeat(p).map((c) => c.quality),
    ['stable', 'missing', 'lost', 'lost'],
  )
  assert.deepEqual(probePeriod(points), { low: 0, high: 45, average: 20, loss: 40 })
  assert.deepEqual(
    runs(
      [
        [0, 0],
        [60000, null],
        [300000, 100],
      ],
      60000,
      meta,
    ),
    [],
  )
})
test('M08: daily traffic uses returned calendar dates and aligned response bounds', () => {
  const from_ms = Date.UTC(2026, 0, 1) - 28800000
  const a = calendarAxis(
    { from_ms, to_ms: from_ms + DAY * 3, generated_at_ms: 0 },
    ['2026-01-02', '2026-01-03'],
    28800000,
  )
  assert.deepEqual([...a.dates!.values()], ['2026-01-01', '2026-01-02', '2026-01-03'])
})
test('M09-11: cast, room paging, all dialogue branches, seats and props', () => {
  const nodes = Array.from({ length: 21 }, (_, i) => ({ ...fresh(), id: String(i) }))
  assert.deepEqual(
    buildRooms(nodes).map((r) => r.type.capacity),
    [16, 8],
  )
  nodes[0].metadata.region = 'A'
  assert.deepEqual(
    buildRooms(nodes.slice(0, 5)).map((r) => r.type.capacity),
    [8, 3, 8],
  )
  for (const c of CHARACTERS) {
    changeRole('a/b', c.key)
    assert.equal(characterOf('a/b'), c)
    assert.ok(c.poke.length >= 3)
  }
  assert.equal(CHARACTERS.length, 8)
  assert.equal(awayCap(16), 4)
  assert.deepEqual(
    [0.1, 0.4, 0.7, 0.95].map((roll) => pickErrand(roll, { neighbour: true, away: 0, cap: 1 })),
    ['coffee', 'stroll', 'visit', 'toilet'],
  )
  assert.equal(deskPose('alert', 0, 0), 'busy')
  assert.equal(deskPose('work', 0, 0), 'stretch')
  for (const host of ['idle', 'work', 'away', 'busy', 'asleep'] as const)
    assert.ok(chatScript({ host, name: 'n', cpu: 2, days: 50 }, 0.9).length)
  assert.equal(chatAt(INTERRUPTED, 2700)?.line.by, 'guest')
  assert.deepEqual(
    [0, 7, 30, 100].map((d) => plantStage(d * 86400)),
    [0, 1, 2, 3],
  )
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => activity(40000 * i, 0, false)),
    ['snack', 'game', 'tv', 'snack', 'out'],
  )
  assert.equal(activity(0, 0, true), 'game')
})
test('M10: ten moments fired from real field transitions; no timer on unknown CPU', () => {
  const n = fresh()
  n.id = 'event-test'
  const now = Date.UTC(2026, 11, 12),
    sec = 1000
  n.service_plan.traffic!.limit_bytes = 1
  n.status.ping_probes[0].loss_count = 8
  n.status.resources.cpu.total_pct = 95
  observe([n], now)
  observe([n], now + 61 * sec)
  assert.equal(moodOf(n.id, now + 61 * sec), 'call')
  n.status.network.ip_probe.ipv4.online = n.status.network.ip_probe.ipv6.online = false
  observe([n], now + 62 * sec)
  n.status.network.ip_probe.ipv4.online = true
  observe([n], now + 63 * sec)
  n.host.platform.boot_time = now
  n.status.resources.cpu.total_pct = 1
  observe([n], now + 64 * sec)
  for (let i = 1; i <= 11; i++) observe([n], now + 64 * sec + i * 60000)
  assert.deepEqual(new Set(log.map((e) => e.kind)), new Set(Object.keys(MOMENTS)))
  n.status.resources.cpu.total_pct = null
  observe([n], now + 1000 * sec)
  assert.equal(moodOf(n.id, now + 2000 * sec), 'work')
  const rows = Array.from({ length: 12 }, (_, i) => ({
    at_ms: now - 60000 * (12 - i),
    cpu_percent: i === 9 ? null : 2,
  })) as ResourcePoint[]
  trackOf(n.id).seed(rows, now)
  assert.equal(trackOf(n.id).idleSince, null)
})
test('M14: focus-preserving zoom and pan', () => {
  const base = fitView([{ x: 500, y: 245 }]),
    anchor = { x: 505, y: 245 },
    pos = toScreen(anchor, base, 720)
  const zoom = zoomAt(base, null, 2, pos, 720),
    screen = toScreen(anchor, zoomedView(base, zoom), 720)
  assert.ok(Math.abs(screen.x - pos.x) < 1e-6)
  assert.ok(panBy(base, zoom, 20, 0, 720).c.x < zoom.c.x)
})
test('M15: signed offset, exact boundary, calendar clamping, independent plans, currencies and estimates', () => {
  const n = fresh(),
    c = n.service_plan.payment!.cycle,
    t = n.service_plan.traffic!.cycle,
    at = Date.UTC(2026, 11, 10)
  const edge = Date.UTC(2026, 11, 15) - 1001
  assert.equal(periodAt(c, at)?.end, edge)
  assert.equal(periodAt(c, edge)?.start, edge)
  assert.equal(periodAt(t, at)?.end, Date.UTC(2026, 11, 15) + 19800123)
  const stamp = (period: Cycle['period'], date: number) =>
    periodAt({ period, date, offset_ms: null }, Date.UTC(2024, 1, 15))
  assert.equal(stamp('monthly', 131)?.end, Date.UTC(2024, 1, 29))
  assert.equal(stamp('quarterly', 240131)?.end, Date.UTC(2024, 3, 30))
  assert.equal(stamp('semi_annual', 19990131)?.end, Date.UTC(2024, 6, 31))
  assert.equal(stamp('annual', 229)?.start, Date.UTC(2023, 1, 28))
  assert.equal(stamp('one_time', 240131)?.end, Date.UTC(2024, 0, 31))
  assert.equal(stamp('one_time', 131), null)
  c.date = 131
  c.offset_ms = 0
  assert.deepEqual(renewals(n, Date.UTC(2024, 0, 1), Date.UTC(2024, 3, 1)), [
    Date.UTC(2024, 0, 31),
    Date.UTC(2024, 1, 29),
    Date.UTC(2024, 2, 31),
  ])
  const b = fresh()
  b.service_plan.payment!.currency = 'JPY'
  b.id = 'other'
  const book = ledger([n, b], at)
  assert.equal(book.monthly.size, 2)
  assert.equal(book.months.length, 12)
  const v = valuation(n, { at: new Date(at), to: 'JPY', rate: 7, ask: 70 }, at)
  assert.equal(v.value, v.r!.amount * 7)
  assert.equal(v.premium, 70 - v.value!)
  assert.equal(watch([b], { cpu: 80, disk: 90, ram: 80 }, at)[0].kind, 'expiry')
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { makeRange, MAX_SPAN_MS, resolutionForSpan } from '../src/config/history.ts'
import { clampLocalConfig, configDefaults, diffLocalOverrides, extractLocalConfig } from '../src/config/schema.ts'
import { exportDeployConfig, parseImportedConfig } from '../src/config/transfer.ts'
import { applyFullSnapshot, applyPartialSnapshot, reconcileWithDiscovery } from '../src/domain/cache.ts'
import {
  cycleInstant,
  expiryReminders,
  nextCycleTime,
  parseCycleDate,
  paymentStatus,
  resolveCycle,
} from '../src/domain/cycle.ts'
import {
  displayName,
  duplicateDisplayNames,
  locationOf,
  matchesQuery,
  nodeTags,
  onlineState,
  uptimeMs,
} from '../src/domain/node.ts'
import {
  appendSpeedSample,
  buildGroupBuckets,
  buildScopeKey,
  filterAndOrderNodes,
  filterByScope,
  scopeKeysForNode,
  summarizeOverview,
} from '../src/domain/overview.ts'
import { latencyTone, normalizeProbeLimit, pickProbes, probeList, probeStats, probeTargets } from '../src/domain/probes.ts'
import { hasSwap, loadList, sumConn, usageOf } from '../src/domain/resources.ts'
import { countRuntimeMilestones, runtimeProgress } from '../src/domain/runtime.ts'
import {
  alignDailySeries,
  alignTimeSeries,
  availabilityTone,
  buildSparkBuckets,
  cumulativeObserved,
  sparkKey,
  summarizeAvailability,
} from '../src/domain/series.ts'
import { sortNodes } from '../src/domain/sort.ts'
import { aggregateRxTx, countedBytes, cycleUsage, deltaBytes, trafficBreakdown } from '../src/domain/traffic.ts'
import { buildHistoryUrl, buildNodeStatsUrl, parseBlingFailure } from '../src/services/http.ts'
import { validateSnapshot } from '../src/services/nodesApi.ts'
import { createQueue } from '../src/services/queue.ts'
import { resolveWsCandidates } from '../src/services/stream.ts'
import { osLogo } from '../src/utils/osLogo.ts'
import { regionToCountryCode } from '../src/utils/region.ts'
import { makeNode } from './helpers.mjs'

test('URL encoding encodes each path segment exactly once (a/b vs a%2Fb vs +)', () => {
  assert.equal(buildNodeStatsUrl('/api/v1/nodes', 'a/b'), '/api/v1/nodes/stats/a%2Fb')
  assert.equal(buildNodeStatsUrl('/api/v1/nodes', 'a%2Fb'), '/api/v1/nodes/stats/a%252Fb')
  assert.equal(buildNodeStatsUrl('/api/v1/nodes', 'lax+01'), '/api/v1/nodes/stats/lax%2B01')
  assert.equal(
    buildHistoryUrl('/api/v1/nodes', 'a/b', ['probes', 'Cloudflare / SG'], { from_ms: 0, to_ms: 60000, resolution_s: 60 }),
    '/api/v1/nodes/a%2Fb/history/probes/Cloudflare%20%2F%20SG?from_ms=0&to_ms=60000&resolution_s=60',
  )
})

test('parseBlingFailure handles problem+json and 403 empty body safely', async () => {
  const r400 = new Response(JSON.stringify({
    type: 'about:blank',
    title: 'Invalid request',
    status: 400,
    code: 'unknown_parameter',
    parameter: 'target_name',
  }), { status: 400, headers: { 'content-type': 'application/problem+json' } })
  const e400 = await parseBlingFailure(r400)
  assert.equal(e400.status, 400)
  assert.equal(e400.code, 'unknown_parameter')
  assert.equal(e400.parameter, 'target_name')

  const r403 = new Response('', { status: 403 })
  const e403 = await parseBlingFailure(r403)
  assert.equal(e403.status, 403)
  assert.equal(e403.code, 'forbidden')

  const r503 = new Response(JSON.stringify({ code: 'storage_unavailable', status: 503 }), {
    status: 503,
    headers: { 'content-type': 'application/problem+json' },
  })
  const e503 = await parseBlingFailure(r503)
  assert.equal(e503.code, 'storage_unavailable')
})

test('Cycle instant matches exact Bling API spec examples and month-end clamping', () => {
  assert.deepEqual(parseCycleDate(115), { year: null, month: 1, day: 15 })
  assert.deepEqual(parseCycleDate(260115), { year: 2026, month: 1, day: 15 })
  assert.deepEqual(parseCycleDate(20260115), { year: 2026, month: 1, day: 15 })
  assert.equal(parseCycleDate(1399), null)

  const pay = cycleInstant(2026, 11, 15, 1001)
  assert.equal(new Date(pay).toISOString(), '2026-12-14T23:59:58.999Z')

  const reset = cycleInstant(2026, 11, 15, -19800123)
  assert.equal(new Date(reset).toISOString(), '2026-12-15T05:30:00.123Z')

  assert.equal(nextCycleTime({ period: 'monthly', date: 115, offset_ms: -19800123 }, reset - 1), reset)
  const afterReset = nextCycleTime({ period: 'monthly', date: 115, offset_ms: -19800123 }, reset)
  assert.equal(new Date(afterReset).toISOString(), '2027-01-15T05:30:00.123Z')

  const feb = nextCycleTime({ period: 'monthly', date: 131, offset_ms: 0 }, Date.UTC(2026, 1, 1))
  assert.equal(new Date(feb).toISOString(), '2026-02-28T00:00:00.000Z')
  const mar = nextCycleTime({ period: 'monthly', date: 131, offset_ms: 0 }, feb)
  assert.equal(new Date(mar).toISOString(), '2026-03-31T00:00:00.000Z')

  const onePast = resolveCycle({ period: 'one_time', date: 20260115, offset_ms: null }, Date.UTC(2026, 5, 1))
  assert.equal(onePast.expired, true)
  assert.equal(nextCycleTime({ period: 'one_time', date: 20260115, offset_ms: null }, Date.UTC(2026, 5, 1)), null)

  const expiredNode = makeNode({
    service_plan: { payment: { cycle: { period: 'one_time', date: 20260115, offset_ms: 0 }, price: 10, currency: 'USD', auto_renew: false }, traffic: null },
  })
  const ps = paymentStatus(expiredNode, Date.UTC(2026, 0, 18))
  assert.equal(ps.expired, true)
  assert.equal(ps.pastDays, 3)
  assert.equal(ps.days, -3)
})

test('Traffic delta, accounting modes, and quarterly fallback never misapply quota', () => {
  assert.equal(deltaBytes(100, null), null)
  assert.equal(deltaBytes(null, 100), null)
  assert.equal(deltaBytes(1000, 600), 400)

  assert.equal(countedBytes({ rx: 400, tx: 200 }, 'sum'), 600)
  assert.equal(countedBytes({ rx: 400, tx: 200 }, 'max'), 400)
  assert.equal(countedBytes({ rx: 400, tx: null }, 'rx'), 400)
  assert.equal(countedBytes({ rx: 400, tx: null }, 'tx'), null)
  assert.equal(countedBytes({ rx: 400, tx: null }, 'sum'), null)

  const monthly = makeNode({
    service_plan: { payment: null, traffic: { cycle: { period: 'monthly', date: 101, offset_ms: 0 }, accounting_mode: 'max', limit_bytes: 1000 } },
  })
  const mu = cycleUsage(monthly)
  assert.equal(mu.kind, 'billing_monthly')
  assert.equal(mu.used, 400)
  assert.equal(mu.limit, 1000)
  assert.equal(mu.percent, 40)

  const quarterly = makeNode({
    service_plan: { payment: null, traffic: { cycle: { period: 'quarterly', date: 101, offset_ms: 0 }, accounting_mode: 'sum', limit_bytes: 5000 } },
  })
  const qu = cycleUsage(quarterly)
  assert.equal(qu.fallback, true)
  assert.equal(qu.kind, 'calendar_month')
  assert.equal(qu.limit, null)
  assert.equal(qu.planUnmatched, true)
  assert.equal(qu.rx, 500)
  assert.equal(qu.tx, 300)

  const rows = trafficBreakdown(quarterly)
  assert.equal(rows.find(r => r.key === 'cal_month').planUnmatchedFallback, true)
  assert.equal(rows.find(r => r.key === 'cal_month').primary, true)

  const agg = aggregateRxTx([{ rx: 100, tx: null }, { rx: 50, tx: 20 }])
  assert.deepEqual(agg, { rx: 150, tx: 20, rxKnown: 2, txKnown: 1, totalNodes: 2 })
})

test('Probe stats respect zero ping_count, zero successful pings, and semantic tones', () => {
  const zero = probeStats({ target: 'A', timestamp: null, ping_count: 0, loss_count: 0, latency_sum_ms: 0, min_latency_ms: null, max_latency_ms: null, latency_variance_ms2: null })
  assert.equal(zero.avg, null)
  assert.equal(zero.loss, null)
  assert.equal(zero.tone, 'unknown')

  const allLost = probeStats({ target: 'B', timestamp: 1000, ping_count: 10, loss_count: 10, latency_sum_ms: 0, min_latency_ms: null, max_latency_ms: null, latency_variance_ms2: null })
  assert.equal(allLost.avg, null)
  assert.equal(allLost.loss, 100)
  assert.equal(allLost.tone, 'danger')

  const ok = probeStats({ target: 'C', timestamp: 1000, ping_count: 60, loss_count: 1, latency_sum_ms: 1180, min_latency_ms: 18, max_latency_ms: 24, latency_variance_ms2: 2.25 })
  assert.equal(ok.avg, 20)
  assert.equal(ok.stddev, 1.5)

  assert.equal(latencyTone(50), 'fast')
  assert.equal(latencyTone(150), 'medium')
  assert.equal(latencyTone(250), 'slow')
  assert.equal(latencyTone(null, true), 'timeout')
  assert.equal(latencyTone(null, false), 'unknown')
  assert.equal(normalizeProbeLimit(0), 3)
  assert.equal(normalizeProbeLimit(4.9), 4)

  const n = makeNode()
  n.status.ping_probes = [
    { target: 'CF', timestamp: 1, ping_count: 1, loss_count: 0, latency_sum_ms: 10, min_latency_ms: 10, max_latency_ms: 10, latency_variance_ms2: 0 },
    { target: '', timestamp: 1, ping_count: 1, loss_count: 0, latency_sum_ms: 10, min_latency_ms: 10, max_latency_ms: 10, latency_variance_ms2: 0 },
    { target: 'CN2', timestamp: 1, ping_count: 1, loss_count: 0, latency_sum_ms: 30, min_latency_ms: 30, max_latency_ms: 30, latency_variance_ms2: 0 },
  ]
  assert.deepEqual(probeTargets(n), ['CF', 'CN2'])
  assert.deepEqual(pickProbes(probeList(n), 'cn2， cf', 1).map(p => p.target), ['CN2', 'CF'])
})

test('Cache rules: partial snapshot never evicts; full snapshot & discovery do', () => {
  const a = makeNode({ id: 'a/b' })
  const b = makeNode({ id: 'a%2Fb' })
  const full = applyFullSnapshot([a, b])
  assert.equal(full.length, 2)

  const updatedA = makeNode({ id: 'a/b', client_timestamp: 999 })
  const afterPartial = applyPartialSnapshot(full, [updatedA])
  assert.equal(afterPartial.length, 2)
  assert.equal(afterPartial.find(n => n.id === 'a/b').client_timestamp, 999)
  assert.equal(afterPartial.find(n => n.id === 'a%2Fb').id, 'a%2Fb')

  const afterDisc = reconcileWithDiscovery(afterPartial, {
    updated: 1000,
    nodes: [{ id: 'a%2Fb', online: true, metadata: { name: null, order: null, region: null, tags: [] } }],
  })
  assert.deepEqual(afterDisc.map(n => n.id), ['a%2Fb'])

  assert.throws(() => validateSnapshot({ updated: 1, servers: [{ id: '' }] }))
  assert.deepEqual(resolveWsCandidates('/api/v1/nodes', 'auto'), ['/api/v1/nodes/stream', '/api/v1/nodes/stats'])
  assert.deepEqual(resolveWsCandidates('/api/v1/nodes', 'off'), [])
})

test('Series alignment, sparklines, and availability summary preserve gaps and nulls', () => {
  const aligned = alignTimeSeries(
    [{ at_ms: 0, v: 1 }, { at_ms: 120_000, v: 3 }],
    60,
    { from_ms: 0, to_ms: 180_000 },
  )
  assert.equal(aligned.points.length, 3)
  assert.equal(aligned.points[1], null)
  assert.equal(aligned.observedCount, 2)

  const empty = alignTimeSeries([], 60, { from_ms: 60_000, to_ms: 60_000 })
  assert.equal(empty.times.length, 0)

  const daily = alignDailySeries(
    [{ day: '2026-01-01', rx_mib: 10, tx_mib: 2 }, { day: '2026-01-03', rx_mib: 5, tx_mib: 1 }],
    { from_ms: Date.UTC(2026, 0, 1), to_ms: Date.UTC(2026, 0, 4) },
    0,
  )
  assert.deepEqual(daily.days, ['2026-01-01', '2026-01-02', '2026-01-03'])
  assert.equal(daily.points[1], null)

  assert.deepEqual(cumulativeObserved([1, null, 2.5]), [1, null, 3.5])

  const sparks = buildSparkBuckets(
    [
      { at_ms: 0, latency_ms: 25, min_latency_ms: 20, max_latency_ms: 30, latency_variance_ms2: 1, packet_loss_percent: 0 },
      { at_ms: 120_000, latency_ms: null, min_latency_ms: null, max_latency_ms: null, latency_variance_ms2: null, packet_loss_percent: 100 },
    ],
    60,
    { from_ms: 0, to_ms: 180_000 },
    3,
  )
  assert.deepEqual(sparks.map(s => s.kind), ['ok', 'gap', 'loss'])
  assert.notEqual(sparkKey('a:b', 'c'), sparkKey('a', 'b:c'))

  const avail = summarizeAvailability([
    { day: '2026-01-01', online_percent: 100 },
    { day: '2026-01-02', online_percent: 90 },
    { day: '2026-01-03', online_percent: null },
  ])
  assert.deepEqual(avail, { total: 3, known: 2, nullDays: 1, avg: 95 })
  assert.equal(availabilityTone(99.9), 'full')
  assert.equal(availabilityTone(99.2), 'good')
  assert.equal(availabilityTone(96), 'warn')
  assert.equal(availabilityTone(80), 'bad')
  assert.equal(availabilityTone(null), 'none')
})

test('Overview grouping, filtering, sorting, runtime milestones, and rolling speed share one source of truth', () => {
  const on = makeNode({ id: 'n1', metadata: { name: 'B', provider: 'P1', order: 1, custom: 'prod', region: 'SG', timezone_offset_ms: 0, tags: [' edge ', 'edge'] } })
  const off = makeNode({ id: 'n2', metadata: { name: 'A', provider: null, order: 2, custom: null, region: null, timezone_offset_ms: 0, tags: [] } })
  off.status.network.ip_probe.ipv4.online = false
  off.status.network.ip_probe.ipv6.online = false

  assert.deepEqual(scopeKeysForNode(on), ['*', 'tag:edge', 'region:SG', 'provider:P1'])
  assert.equal(buildScopeKey('tag', 'edge'), 'tag:edge')
  assert.deepEqual(buildGroupBuckets([on, off], 'tag'), [
    { value: null, count: 2 },
    { value: 'edge', count: 1 },
    { value: '', count: 1 },
  ])
  assert.deepEqual(filterByScope([on, off], 'tag', '').map(n => n.id), ['n2'])
  assert.deepEqual(filterAndOrderNodes([off, on], new Map(), '', 'all').map(n => n.id), ['n1', 'n2'])
  assert.deepEqual(sortNodes([off, on], 'cpu', 'ascending', new Map(), 0).map(n => n.id), ['n1', 'n2'])
  assert.deepEqual(sortNodes([on, off], 'name', 'ascending', new Map(), 0).map(n => n.id), ['n2', 'n1'])

  const summary = summarizeOverview([on, off], new Map())
  assert.equal(summary.onlineCount, 1)
  assert.deepEqual(summary.stacks, { dual: 1, v4: 0, v6: 0 })
  assert.equal(summary.speed.rx, 1024)

  const hist = appendSpeedSample(new Map(), [on, off], new Map(), 1000)
  assert.deepEqual(hist.get('tag:edge'), [{ atMs: 1000, rx: 1024, tx: 512 }])
  assert.deepEqual(hist.get('tag:'), [{ atMs: 1000, rx: 0, tx: 0 }])

  assert.equal(runtimeProgress(86_400 * 3 + 43_200).label, '03')
  assert.equal(runtimeProgress(86_400 * 3 + 43_200).progress, 50)
  assert.deepEqual(countRuntimeMilestones([on, off], new Map(), 0).map(m => m.count), [1, 0, 0])
  assert.deepEqual(nodeTags(on, true).map(t => t.key), ['t:edge', 'c:prod'])
})

test('Node helpers, region/OS mapping, expiry reminders, config schema/transfer, and queue', async () => {
  const n = makeNode({ id: 'edge-02', metadata: { name: null, provider: null, order: null, custom: null, region: null, timezone_offset_ms: null, tags: [] } })
  assert.equal(displayName(n), 'edge-02')
  assert.equal(locationOf(n).configured, false)
  assert.equal(locationOf(n).source, 'ipv4')
  assert.equal(locationOf(n).text, 'SG')
  assert.equal(uptimeMs(n), 86_400_000)
  assert.equal(loadList(n)[0].periodMs, 60_000)
  assert.equal(sumConn(n, 'tcp'), 15)
  assert.equal(sumConn(n, 'udp'), null)
  assert.equal(usageOf(n, 'memory').percent, 25)
  assert.equal(hasSwap(usageOf(n, 'swap')), false)
  assert.equal(matchesQuery(n, 'edge-02'), true)
  assert.equal(duplicateDisplayNames([makeNode({ id: '1' }), makeNode({ id: '2' })]).has('Edge 01'), true)

  n.status.network.ip_probe.ipv4.online = null
  n.status.network.ip_probe.ipv6.online = null
  assert.equal(onlineState(n, true).stack, 'unknown')
  assert.equal(onlineState(n, false).online, false)
  assert.equal(onlineState(n, false).offlineReason, 'unprobed')

  assert.equal(regionToCountryCode('Singapore'), 'SG')
  assert.equal(regionToCountryCode('法兰克福'), 'DE')
  assert.equal(regionToCountryCode('UK'), 'GB')
  assert.equal(regionToCountryCode('🇯🇵'), 'JP')
  assert.equal(regionToCountryCode('Mars-01'), null)
  assert.equal(osLogo('Alpine Linux 3.21').id, 'alpine')

  const now = Date.UTC(2026, 11, 13, 0, 0, 0)
  const soon = makeNode({
    id: 'soon',
    service_plan: { payment: { cycle: { period: 'monthly', date: 115, offset_ms: 1001 }, price: 9.99, currency: 'USD', auto_renew: true }, traffic: null },
  })
  assert.equal(expiryReminders([soon], 7, now).upcoming.length, 1)

  assert.equal(resolutionForSpan(MAX_SPAN_MS.minute), 60)
  assert.equal(resolutionForSpan(MAX_SPAN_MS.minute + 1), 3600)
  assert.deepEqual(makeRange(10_000, 5_000, 20_000), { from_ms: 15_000, to_ms: 20_000 })

  const json = exportDeployConfig(configDefaults)
  assert.equal(parseImportedConfig(json).ignored, 0)
  assert.throws(() => parseImportedConfig('{"pingProbes": 99}'))
  assert.deepEqual(diffLocalOverrides(configDefaults, { showPrice: false, siteName: 'hacked' }), { showPrice: false })
  const clamped = clampLocalConfig({ ...extractLocalConfig(configDefaults), pingProbes: 99, expiryReminderDays: -5 })
  assert.equal(clamped.pingProbes, 6)
  assert.equal(clamped.expiryReminderDays, 0)

  const q = createQueue(2)
  let active = 0
  let peak = 0
  await Promise.all([1, 2, 3, 4].map(() => q(async () => {
    active++
    peak = Math.max(peak, active)
    await new Promise(r => setTimeout(r, 15))
    active--
  })))
  assert.equal(peak, 2)
})

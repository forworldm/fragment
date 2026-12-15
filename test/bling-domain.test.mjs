import assert from 'node:assert/strict'
import test from 'node:test'

import { buildHistoryUrl, buildNodeStatsUrl, parseBlingFailure } from '../src/api/client.ts'
import { createQueue } from '../src/api/queue.ts'
import {
  applyFullSnapshot,
  applyPartialSnapshot,
  reconcileWithDiscovery,
  resolveWsCandidates,
  validateSnapshot,
} from '../src/api/stream.ts'
import { displayName, duplicateDisplayNames, locationOf, matchesQuery, onlineState, uptimeMs } from '../src/domain/node.ts'
import { pickProbes, probeList, probeStats, probeTargets } from '../src/domain/probes.ts'
import { loadList, sumConn, usageOf } from '../src/domain/resources.ts'
import { alignDailySeries, alignTimeSeries, buildSparkBuckets, cumulativeObserved } from '../src/domain/series.ts'
import {
  aggregateRxTx,
  countedBytes,
  cycleInstant,
  cycleUsage,
  deltaBytes,
  expiryReminders,
  nextCycleTime,
  parseCycleDate,
  resolveCycle,
} from '../src/domain/traffic.ts'
import { exportDeployConfig, parseImportedConfig } from '../src/lib/config-transfer.ts'
import { configDefaults } from '../src/api/config.ts'
import { regionToCountryCode } from '../src/lib/region.ts'

function makeNode(overrides = {}) {
  return {
    id: 'node-01',
    client_timestamp: 1797249599000,
    metadata: {
      name: 'Edge 01',
      provider: 'Example Cloud',
      order: 1,
      custom: null,
      region: 'Singapore',
      timezone_offset_ms: 28800000,
      tags: ['edge'],
    },
    service_plan: { payment: null, traffic: null },
    host: {
      platform: { os: 'Debian 12', kernel: '6.8.0', virtualization: 'kvm', boot_time: 1797163199000 },
      cpu: { model: 'AMD EPYC 7763', GNU: undefined, logical_cores: 4 },
      memory: { total_bytes: 4096 },
      swap: { total_bytes: 0 },
      disk: { total_bytes: 10000 },
    },
    status: {
      resources: {
        cpu: { total_pct: 12.5, user_pct: 8, system_pct: 4, iowait_pct: 0.5, steal_pct: 0 },
        load: [{ period_ms: 300000, value: 0.4 }, { period_ms: 60000, value: 0.8 }],
        memory: { used_bytes: 1024 },
        swap: { used_bytes: 0 },
        disk: { used_bytes: 5000, read_rate: 100, write_rate: 200 },
        tasks: { processes: 50, threads: 120 },
      },
      network: {
        ip_probe: {
          ipv4: { source: 'ipinfo', address: null, reported_region: 'SG', online: true },
          ipv6: { source: 'ipinfo', address: null, reported_region: 'SG', online: true },
        },
        snapshots: {
          calendar: { day: { rx: 900, tx: 400 }, month: { rx: 500, tx: 200 }, year: { rx: 100, tx: 50 } },
          billing: { daily: { rx: 850, tx: 380 }, monthly: { rx: 600, tx: 300 }, annual: { rx: 200, tx: 100 } },
        },
        traffic: {
          rate: { rx: 1024, tx: 512 },
          total: { rx: 1000, tx: 500 },
          recent: { rx: 100, tx: 50 },
        },
      },
      connections: {
        ipv4: { tcp: 10, udp: null, time_wait: 2, raw: 0 },
        ipv6: { tcp: 5, udp: null, time_wait: null, raw: 0 },
      },
      ping_probes: [],
    },
    ...overrides,
  }
}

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

  // Spec examples for 2026-12-15:
  const pay = cycleInstant(2026, 11, 15, 1001)
  assert.equal(new Date(pay).toISOString(), '2026-12-14T23:59:58.999Z')

  const reset = cycleInstant(2026, 11, 15, -19800123)
  assert.equal(new Date(reset).toISOString(), '2026-12-15T05:30:00.123Z')

  // Reaching the exact reset millisecond enters the next cycle.
  const afterReset = nextCycleTime({ period: 'monthly', date: 115, offset_ms: -19800123 }, reset)
  assert.equal(new Date(afterReset).toISOString(), '2027-01-15T05:30:00.123Z')

  // Month-end clamping: Jan 31 -> Feb 28 (2026 non-leap) -> Mar 31.
  const feb = nextCycleTime({ period: 'monthly', date: 131, offset_ms: 0 }, Date.UTC(2026, 1, 1))
  assert.equal(new Date(feb).toISOString(), '2026-02-28T00:00:00.000Z')
  const mar = nextCycleTime({ period: 'monthly', date: 131, offset_ms: 0 }, feb)
  assert.equal(new Date(mar).toISOString(), '2026-03-31T00:00:00.000Z')

  // One-time expired vs upcoming.
  const onePast = resolveCycle({ period: 'one_time', date: 20260115, offset_ms: null }, Date.UTC(2026, 5, 1))
  assert.equal(onePast.expired, true)
  assert.equal(nextCycleTime({ period: 'one_time', date: 20260115, offset_ms: null }, Date.UTC(2026, 5, 1)), null)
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
  assert.equal(mu.used, 400) // max(1000-600, 500-300)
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

  const agg = aggregateRxTx([{ rx: 100, tx: null }, { rx: 50, tx: 20 }])
  assert.deepEqual(agg, { rx: 150, tx: 20, rxKnown: 2, txKnown: 1, totalNodes: 2 })
})

test('Probe stats respect zero ping_count and zero successful pings', () => {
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

test('Series alignment preserves gaps and separates 100% loss from missing buckets', () => {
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
})

test('Node helpers, region mapping, expiry reminders, queue, and config transfer', async () => {
  const n = makeNode({ id: 'edge-02', metadata: { name: null, provider: null, order: null, custom: null, region: null, timezone_offset_ms: null, tags: [] } })
  assert.equal(displayName(n), 'edge-02')
  assert.equal(locationOf(n).configured, false)
  assert.equal(locationOf(n).text, 'SG')
  assert.equal(uptimeMs(n), 86_400_000)
  assert.equal(loadList(n)[0].periodMs, 60_000)
  assert.equal(sumConn(n, 'tcp'), 15)
  assert.equal(sumConn(n, 'udp'), null)
  assert.equal(usageOf(n, 'memory').percent, 25)
  assert.equal(matchesQuery(n, 'edge-02'), true)
  assert.equal(duplicateDisplayNames([makeNode({ id: '1' }), makeNode({ id: '2' })]).has('Edge 01'), true)

  n.status.network.ip_probe.ipv4.online = null
  n.status.network.ip_probe.ipv6.online = null
  assert.equal(onlineState(n, true).stack, 'unknown')
  assert.equal(onlineState(n, false).online, false)

  assert.equal(regionToCountryCode('Singapore'), 'SG')
  assert.equal(regionToCountryCode('法兰克福'), 'DE')
  assert.equal(regionToCountryCode('UK'), 'GB')
  assert.equal(regionToCountryCode('🇯🇵'), 'JP')
  assert.equal(regionToCountryCode('Mars-01'), null)

  const now = Date.UTC(2026, 11, 13, 0, 0, 0)
  const soon = makeNode({
    id: 'soon',
    service_plan: { payment: { cycle: { period: 'monthly', date: 115, offset_ms: 1001 }, price: 9.99, currency: 'USD', auto_renew: true }, traffic: null },
  })
  const rem = expiryReminders([soon], 7, now)
  assert.equal(rem.upcoming.length, 1)

  const json = exportDeployConfig(configDefaults)
  assert.equal(parseImportedConfig(json).ignored, 0)
  assert.throws(() => parseImportedConfig('{"pingProbes": 99}'))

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

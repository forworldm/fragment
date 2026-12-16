import assert from 'node:assert/strict'
import test from 'node:test'

import { computeBarCells } from '../src/chart/bar.ts'
import { drawPixelChart } from '../src/chart/renderer.ts'
import { axisTop, buildXLabels, buildYLabels, nearestTimeIndex, resolveChartDomain } from '../src/chart/scale.ts'
import { formatApiError } from '../src/presentation/errors.ts'
import {
  buildConnectionChart,
  buildLoadChart,
  buildMergedProbes,
  buildResourceCharts,
  buildTrafficView,
  resolveSharedHistoryAxis,
  singleProbeTop,
} from '../src/presentation/historyCharts.ts'
import {
  locationSourceLabel,
  onlineBadge,
  onlineLabel,
  paymentReminderLabel,
  paymentShortLabel,
  trafficRowHint,
} from '../src/presentation/labels.ts'
import { buildCpuParts } from '../src/presentation/nodeDetail.ts'
import { latencyColor, sparkBarHeight, tagColor } from '../src/presentation/tones.ts'
import { BlingApiError } from '../src/services/errors.ts'

test('load charts align retained windows to the newest snapshot regardless of window order', () => {
  const item = (periodMs, from, points) => ({
    periodMs,
    env: {
      data: { interval_seconds: 60, points },
      meta: { from_ms: from, to_ms: from + 180_000 },
    },
  })
  const retained = item(60_000, 0, [
    { at_ms: 0, load: 1 },
    { at_ms: 59_999, load: 99 },
    { at_ms: 120_000, load: 3 },
  ])
  const refreshed = item(300_000, 60_000, [
    { at_ms: 60_000, load: 4 },
    { at_ms: 120_000, load: 5 },
    { at_ms: 180_000, load: 6 },
  ])
  for (const items of [[retained, refreshed], [refreshed, retained]]) {
    const chart = buildLoadChart(items, 6)
    assert.deepEqual(chart.times, [60_000, 120_000, 180_000])
    assert.equal(chart.fromMs, 60_000)
    assert.equal(chart.toMs, 240_000)
    assert.deepEqual(chart.series[items.indexOf(retained)].values, [null, 3, null])
    assert.deepEqual(chart.series[items.indexOf(refreshed)].values, [4, 5, 6])
  }
})

test('formatApiError preserves exact user-facing Chinese messages for Bling problem codes', () => {
  assert.equal(formatApiError(new BlingApiError(400, 'unknown_parameter', { parameter: 'target_name' }), 'x'), '包含不支持的查询参数（target_name）')
  assert.equal(formatApiError(new BlingApiError(403, 'forbidden'), 'x'), '请求路径或方法未匹配（HTTP 403）')
  assert.equal(formatApiError(new BlingApiError(503, 'storage_unavailable'), 'x'), '历史存储未启用、暂不可用或读取超时（HTTP 503）')
  assert.equal(formatApiError(new BlingApiError(502, 'http_502'), 'x'), '服务暂时不可用（HTTP 502）')
  assert.equal(formatApiError(new BlingApiError(418, 'http_418', { title: 'Teapot' }), 'x'), 'Teapot（HTTP 418）')
  assert.equal(formatApiError(new BlingApiError(0, 'network_error'), 'x'), '网络连接失败')
  assert.equal(formatApiError('unknown', 'fallback'), 'fallback')
})

test('presentation labels and tones map domain codes cleanly', () => {
  assert.equal(onlineBadge({ online: true, v4: true, v6: true, stack: 'dual' }), 'V4+V6')
  assert.equal(onlineLabel({ online: false, v4: false, v6: false, stack: 'off', offlineReason: 'both_unreachable' }), '离线（IPv4 / IPv6 均不可达）')
  assert.equal(onlineLabel({ online: false, v4: null, v6: null, stack: 'off', offlineReason: 'unprobed' }), '离线或尚未收到有效 IP 探测')
  assert.equal(locationSourceLabel({ text: 'SG', configured: false, source: 'ipv6' }), 'IPv6 探测地区（未配置节点地区）：SG')
  assert.equal(paymentShortLabel({ atMs: 0, recurring: true, expired: false, autoRenew: true, days: 0, hours: 5, pastDays: 0, isToday: false }), '5h')
  assert.equal(paymentReminderLabel({ atMs: 0, recurring: false, expired: true, autoRenew: false, days: -2, hours: 0, pastDays: 2, isToday: false }), '已过 2 天')
  assert.equal(trafficRowHint({ key: 'cal_month', rx: 1, tx: 1, sum: 2, planUnmatchedFallback: true }), '当前套餐周期无对应计费快照，主展示回退至此项')
  assert.equal(latencyColor(40), 'var(--green)')
  assert.equal(latencyColor(null, true), 'var(--red)')
  assert.equal(sparkBarHeight({ kind: 'gap', atMs: 0 }), 17)
  assert.equal(sparkBarHeight({ kind: 'loss', atMs: 0, lossPct: 100 }), 100)
  assert.match(tagColor('edge'), /^var\(--(green|blue|yellow|purple|red)\)$/)
  assert.equal(buildCpuParts({ total: 10, user: 6, system: null, iowait: 4, steal: null, cores: 2 }).length, 2)
})

test('chart scale, bar allocation, and pixel renderer work without DOM/Vue', () => {
  assert.equal(axisTop(15, 20, 10, 100), 20)
  assert.equal(nearestTimeIndex([10, 20, 30, 40], 24), 1)
  assert.equal(nearestTimeIndex([10, 20, 30, 40], 26), 2)
  assert.deepEqual(resolveChartDomain([100], undefined, undefined, 60), { from: 100, to: 160 })
  assert.equal(buildYLabels(100, v => `${v}%`).length, 5)
  assert.equal(buildXLabels([0, 50, 100, 150], 0, 100, v => String(v)).length, 3)

  const cells = computeBarCells(50, 10, undefined, [
    { value: 30, color: 'var(--green)' },
    { value: 20, color: 'var(--blue)' },
  ])
  assert.equal(cells.filter(Boolean).length, 5)
  assert.equal(cells.filter(c => c === 'var(--green)').length, 3)
  assert.equal(cells.filter(c => c === 'var(--blue)').length, 2)
  assert.deepEqual(computeBarCells(null, 4), [undefined, undefined, undefined, undefined])

  const ops = []
  const fakeCanvas = {
    width: 0,
    height: 0,
    style: {},
    getContext: () => ({
      fillStyle: '',
      globalAlpha: 1,
      clearRect: (...a) => ops.push(['clear', ...a]),
      fillRect: (...a) => ops.push(['rect', ...a]),
    }),
  }
  drawPixelChart(fakeCanvas, 100, 40, {
    times: [0, 60, 120],
    series: [{ name: 'CPU', color: '--green', values: [10, null, 50] }],
    bands: [{ min: [5, null, 40], max: [15, null, 60], color: '--green' }],
    from: 0,
    to: 180,
    maxGap: 90,
    top: 100,
    stepMs: 60,
    mode: 'step',
    stacked: false,
    px: 2,
    axes: true,
    fill: true,
  }, () => '#2fa85a')
  assert.equal(fakeCanvas.width, 50)
  assert.equal(fakeCanvas.height, 20)
  assert.ok(ops.some(o => o[0] === 'rect'))
})

test('historyCharts builds traffic, connection, and merged probe view models', () => {
  const tv = buildTrafficView([10, null, 5], [2, null, 3], 'cum')
  assert.deepEqual(tv.series[0].values, [10, null, 15])
  assert.equal(tv.sumRx, 15)
  assert.equal(tv.sumTx, 5)

  const conn = buildConnectionChart([
    { at_ms: 0, cpu_percent: null, memory_percent: null, disk_percent: null, rx_bytes_per_second: null, tx_bytes_per_second: null, processes: null, threads: null, ipv4_tcp: 4, ipv4_udp: null, ipv6_tcp: 6, ipv6_udp: null },
  ], false)
  assert.deepEqual(conn.series[0].values, [10])
  assert.deepEqual(conn.series[1].values, [null])

  const results = new Map([
    ['CF', {
      status: 'ok',
      env: {
        data: {
          node_key: 'n1',
          interval_seconds: 60,
          target_name: 'CF',
          points: [
            { at_ms: 0, latency_ms: null, min_latency_ms: null, max_latency_ms: null, latency_variance_ms2: null, packet_loss_percent: 100 },
            { at_ms: 60_000, latency_ms: 20, min_latency_ms: 18, max_latency_ms: 24, latency_variance_ms2: 4, packet_loss_percent: 0 },
          ],
        },
        meta: { from_ms: 0, to_ms: 120_000, generated_at_ms: 120_000 },
      },
    }],
    ['NEW', { status: 'not_found' }],
  ])
  const merged = buildMergedProbes(['CF', 'NEW'], results, new Set(), true, 1)
  assert.equal(merged.entries[0].notes[0], '100% 丢包')
  assert.equal(merged.entries[0].notes[1], '(18–24ms σ2.0)')
  assert.equal(merged.entries[1].status, 'not_found')
  assert.equal(merged.shown.length, 1)
  assert.equal(singleProbeTop(merged.entries[0]), 40)
})

test('shared history axis aligns retained resources, load, and probes to the newest window and truncates out-of-range points', () => {
  const resOld = {
    data: {
      node_key: 'n1',
      interval_seconds: 60,
      points: [
        { at_ms: 0, cpu_percent: 10, memory_percent: 20, disk_percent: 30, rx_bytes_per_second: 100, tx_bytes_per_second: 50, processes: 1, threads: 2, ipv4_tcp: 1, ipv4_udp: 0, ipv6_tcp: 0, ipv6_udp: 0 },
        { at_ms: 59_999, cpu_percent: 99, memory_percent: 99, disk_percent: 99, rx_bytes_per_second: 999, tx_bytes_per_second: 999, processes: 9, threads: 9, ipv4_tcp: 9, ipv4_udp: 0, ipv6_tcp: 0, ipv6_udp: 0 },
        { at_ms: 60_000, cpu_percent: 15, memory_percent: 25, disk_percent: 35, rx_bytes_per_second: 200, tx_bytes_per_second: 80, processes: 2, threads: 4, ipv4_tcp: 3, ipv4_udp: 1, ipv6_tcp: 2, ipv6_udp: 0 },
        { at_ms: 120_000, cpu_percent: 20, memory_percent: 30, disk_percent: 40, rx_bytes_per_second: 300, tx_bytes_per_second: 120, processes: 3, threads: 6, ipv4_tcp: 4, ipv4_udp: 2, ipv6_tcp: 1, ipv6_udp: 1 },
        { at_ms: 240_000, cpu_percent: 88, memory_percent: 88, disk_percent: 88, rx_bytes_per_second: 888, tx_bytes_per_second: 888, processes: 8, threads: 8, ipv4_tcp: 8, ipv4_udp: 0, ipv6_tcp: 0, ipv6_udp: 0 },
      ],
    },
    meta: { from_ms: 0, to_ms: 180_000, generated_at_ms: 180_000 },
  }
  const loadOld = {
    periodMs: 60_000,
    env: {
      data: { node_key: 'n1', interval_seconds: 60, window_ms: 60_000, points: [{ at_ms: 0, load: 0.5 }, { at_ms: 120_000, load: 1.5 }] },
      meta: { from_ms: 0, to_ms: 180_000, generated_at_ms: 180_000 },
    },
  }
  const probeNew = {
    data: {
      node_key: 'n1',
      interval_seconds: 60,
      target_name: 'CF',
      points: [60_000, 120_000, 180_000].map(at_ms => ({
        at_ms, latency_ms: 18, min_latency_ms: 16, max_latency_ms: 20, latency_variance_ms2: 1, packet_loss_percent: 0,
      })),
    },
    meta: { from_ms: 60_000, to_ms: 240_000, generated_at_ms: 240_000 },
  }
  const wrongInterval = {
    data: { interval_seconds: 3600, points: [] },
    meta: { from_ms: 0, to_ms: 7_200_000, generated_at_ms: 7_200_000 },
  }
  const degenerate = {
    data: { interval_seconds: 60, points: [] },
    meta: { from_ms: 600_000, to_ms: 600_000, generated_at_ms: 600_000 },
  }

  const axis = resolveSharedHistoryAxis([resOld, loadOld.env, probeNew, wrongInterval, degenerate, null], 60)
  assert.deepEqual(axis, { fromMs: 60_000, toMs: 240_000, intervalSeconds: 60 })

  const res = buildResourceCharts(resOld, 1, axis)
  const conn = buildConnectionChart(res.aligned.points, false)
  const load = buildLoadChart([loadOld], 1, axis)
  const probes = buildMergedProbes(['CF'], new Map([['CF', { status: 'ok', env: probeNew }]]), new Set(), true, 1, new Map(), axis)

  assert.deepEqual(res.aligned.times, [60_000, 120_000, 180_000])
  assert.deepEqual(load.times, res.aligned.times)
  assert.deepEqual(probes.times, res.aligned.times)
  assert.equal(res.aligned.fromMs, 60_000)
  assert.equal(res.aligned.toMs, 240_000)
  assert.deepEqual(res.ticks, probes.ticks)
  assert.deepEqual(load.ticks, probes.ticks)
  assert.deepEqual(res.cpu.series[0].values, [15, 20, null])
  assert.deepEqual(res.net.series[0].values, [200, 300, null])
  assert.deepEqual(conn.series[0].values, [5, 5, null])
  assert.deepEqual(load.series[0].values, [null, 1.5, null])
  assert.equal(res.aligned.observedCount, 2)
  assert.equal(res.hasChartData, true)

  // When a newer shared axis moves completely past retained points, all slots become null while keeping chart mounted.
  const farAxis = { fromMs: 600_000, toMs: 780_000, intervalSeconds: 60 }
  const resShifted = buildResourceCharts(resOld, 1, farAxis)
  assert.equal(resShifted.aligned.observedCount, 0)
  assert.deepEqual(resShifted.cpu.series[0].values, [null, null, null])
  assert.equal(resShifted.hasChartData, true)
  const loadShifted = buildLoadChart([loadOld], 1, farAxis)
  assert.equal(loadShifted.observed, 0)
  assert.deepEqual(loadShifted.series[0].values, [null, null, null])
  assert.equal(loadShifted.hasChartData, true)
  const probesShifted = buildMergedProbes(['CF'], new Map([['CF', { status: 'ok', env: probeNew }]]), new Set(), false, 1, new Map(), farAxis)
  assert.equal(probesShifted.entries[0].observed, 0)
  assert.deepEqual(probesShifted.entries[0].values, [null, null, null])
  assert.equal(probesShifted.hasAnyChartData, true)

  // A genuinely empty response on its own axis does not report chart data.
  const resEmpty = { data: { ...resOld.data, points: [] }, meta: { from_ms: 600_000, to_ms: 780_000, generated_at_ms: 780_000 } }
  assert.equal(buildResourceCharts(resEmpty, 1, farAxis).hasChartData, false)
})

test('resolveSharedHistoryAxis breaks ties on to_ms by from_ms and generated_at_ms', () => {
  const a = { data: { interval_seconds: 60 }, meta: { from_ms: 0, to_ms: 180_000, generated_at_ms: 100 } }
  const b = { data: { interval_seconds: 60 }, meta: { from_ms: 60_000, to_ms: 180_000, generated_at_ms: 50 } }
  const c = { data: { interval_seconds: 60 }, meta: { from_ms: 60_000, to_ms: 180_000, generated_at_ms: 200 } }
  assert.deepEqual(resolveSharedHistoryAxis([a, b, c]), { fromMs: 60_000, toMs: 180_000, intervalSeconds: 60 })
  assert.equal(resolveSharedHistoryAxis([]), null)
})

test('incompatible resolution leaves the linked chart grid empty instead of misaligning buckets', () => {
  const resOld = {
    data: {
      interval_seconds: 60,
      points: [{
        at_ms: 60_000, cpu_percent: 10, memory_percent: 20, disk_percent: 30,
        rx_bytes_per_second: 1, tx_bytes_per_second: 2,
        ipv4_tcp: 1, ipv6_tcp: 0, ipv4_udp: 0, ipv6_udp: 0, processes: 1, threads: 2,
      }],
    },
    meta: { from_ms: 0, to_ms: 180_000, generated_at_ms: 180_000 },
  }
  const hourAxis = { fromMs: 0, toMs: 7_200_000, intervalSeconds: 3600 }
  const res = buildResourceCharts(resOld, 24, hourAxis)
  assert.equal(res.aligned.observedCount, 0)
  assert.deepEqual(res.cpu.series[0].values, [null, null])
})

test('an explicit shared axis stays authoritative when a retained source has an incompatible resolution', () => {
  const shared = { fromMs: 60_000, toMs: 240_000, intervalSeconds: 60 }
  const meta = { from_ms: 0, to_ms: 3_600_000, generated_at_ms: 3_600_000 }
  const resources = { meta, data: { interval_seconds: 3600, points: [{ at_ms: 120_000, cpu_percent: 99 }] } }
  const load = { periodMs: 60_000, env: { meta, data: { interval_seconds: 3600, points: [{ at_ms: 120_000, load: 99 }] } } }
  const probe = { meta, data: { interval_seconds: 3600, points: [{ at_ms: 120_000, latency_ms: 999 }] } }
  const resourceChart = buildResourceCharts(resources, 1, shared)
  const loadChart = buildLoadChart([load], 1, shared)
  const probeChart = buildMergedProbes(['OLD'], new Map([['OLD', { status: 'ok', env: probe }]]), new Set(), false, 1, new Map(), shared)
  const times = [60_000, 120_000, 180_000]
  assert.deepEqual(resourceChart.aligned.times, times)
  assert.deepEqual(loadChart.times, times)
  assert.deepEqual(probeChart.times, times)
  assert.deepEqual(resourceChart.cpu.series[0].values, [null, null, null])
  assert.deepEqual(loadChart.series[0].values, [null, null, null])
  assert.deepEqual(probeChart.entries[0].values, [null, null, null])
  assert.equal(resourceChart.aligned.observedCount, 0)
  assert.equal(loadChart.observed, 0)
  assert.equal(probeChart.entries[0].observed, 0)
  assert.equal(resourceChart.hasChartData, true)
  assert.equal(loadChart.hasChartData, true)
  assert.equal(probeChart.hasAnyChartData, true)

  // A linked group with no compatible axis must not silently fall back to different private axes.
  assert.equal(buildResourceCharts(resources, 1, null).aligned, null)
  assert.equal(buildLoadChart([load], 1, null), null)
  const withoutAxis = buildMergedProbes(['OLD'], new Map([['OLD', { status: 'ok', env: probe }]]), new Set(), false, 1, new Map(), null)
  assert.deepEqual(withoutAxis.times, [])
  assert.equal(withoutAxis.hasAnyChartData, false)
})

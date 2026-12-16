import assert from 'node:assert/strict'
import test from 'node:test'

import { computeBarCells } from '../src/chart/bar.ts'
import { drawPixelChart } from '../src/chart/renderer.ts'
import { axisTop, buildXLabels, buildYLabels, nearestTimeIndex, resolveChartDomain } from '../src/chart/scale.ts'
import { formatApiError } from '../src/presentation/errors.ts'
import {
  buildConnectionChart,
  buildMergedProbes,
  buildTrafficView,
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

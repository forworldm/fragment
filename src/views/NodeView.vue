<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { BlingApiError, isAbortError } from '@/api/client'
import { config } from '@/api/config'
import {
  AVAILABILITY_RANGES,
  DAILY_TRAFFIC_RANGES,
  DAY_MS,
  fetchAvailabilityHistory,
  fetchDailyTrafficHistory,
  fetchLoadHistory,
  fetchProbeHistory,
  fetchResourceHistory,
  fetchTrafficHistory,
  HOUR_MS,
  makeRange,
  MAX_SPAN_MS,
  resolutionForSpan,
  RESOURCE_RANGES,
  TRAFFIC_RANGES,
} from '@/api/history'
import { discoveryOnline, fetchSingleNode, hasFullSnapshot, nodes, snapshotUpdated } from '@/api/stream'
import type {
  AvailabilityData,
  ConnectionCounts,
  DailyTrafficData,
  HistoryEnvelope,
  IpProbe,
  LoadHistoryData,
  ProbeHistoryData,
  ResourceHistoryData,
  TrafficHistoryData,
} from '@/api/types'
import NodeTags from '@/components/NodeTags.vue'
import PixelAvailability from '@/components/PixelAvailability.vue'
import PixelBar, { type BarSegment } from '@/components/PixelBar.vue'
import PixelChart, { type ChartBand, type Series } from '@/components/PixelChart.vue'
import PixelFlag from '@/components/PixelFlag.vue'
import PixelIcon from '@/components/PixelIcon.vue'
import PixelOsLogo from '@/components/PixelOsLogo.vue'
import { displayName, locationOf, onlineState, uptimeMs } from '@/domain/node'
import { latencyColor, probeList, probeTargets } from '@/domain/probes'
import { cpuOf, diskIo, loadList, netRate, sumConn, tasksOf, usageOf } from '@/domain/resources'
import { alignDailySeries, alignTimeSeries, cumulativeObserved } from '@/domain/series'
import { cycleUsage, nextCycleTime, paymentStatus, trafficBreakdown } from '@/domain/traffic'
import {
  ago,
  axisTop,
  bytes,
  clockFor,
  cpuName,
  formatDateTime,
  formatLoad,
  formatLoss,
  formatMiB,
  formatMs,
  formatTzOffset,
  formatUtcExact,
  formatWindow,
  modeLabel,
  money,
  osName,
  pair,
  paymentPeriodLabel,
  pct,
  rate,
  tickClock,
  timeTicks,
  trafficPeriodLabel,
  uptime,
  utcDayLabel,
  utcDayTick,
} from '@/lib/format'
import { runtimeProgress } from '@/lib/runtime'

const props = defineProps<{ id: string }>()

const node = computed(() => nodes.value?.find(n => n.id === props.id) ?? null)
const singleLoading = ref(false)
const singleError = ref('')
let singleAc: AbortController | undefined

// Direct-link & fresh single-node snapshot lookup (`GET /api/v1/nodes/stats/{node_id}`).
async function ensureSingleNode(id: string) {
  singleAc?.abort()
  const ac = singleAc = new AbortController()
  singleError.value = ''
  singleLoading.value = !node.value
  try {
    await fetchSingleNode(id, ac.signal)
  }
  catch (err) {
    if (isAbortError(err)) return
    if (err instanceof BlingApiError && err.status === 404) {
      singleError.value = '节点不存在或已注销（HTTP 404）'
    }
    else if (!node.value) {
      singleError.value = err instanceof Error ? err.message : '加载节点失败'
    }
  }
  finally {
    if (singleAc === ac) singleLoading.value = false
  }
}

// ---- Realtime derived state ----

const nowMs = computed(() => snapshotUpdated.value > 0 ? snapshotUpdated.value : Date.now())
const state = computed(() => node.value ? onlineState(node.value, discoveryOnline.value.get(node.value.id)) : null)
const loc = computed(() => node.value ? locationOf(node.value) : null)
const cpu = computed(() => node.value ? cpuOf(node.value) : null)
const mem = computed(() => node.value ? usageOf(node.value, 'memory') : null)
const swap = computed(() => node.value ? usageOf(node.value, 'swap') : null)
const disk = computed(() => node.value ? usageOf(node.value, 'disk') : null)
const loads = computed(() => node.value ? loadList(node.value) : [])
const tasks = computed(() => node.value ? tasksOf(node.value) : null)
const speed = computed(() => node.value ? netRate(node.value) : null)
const io = computed(() => node.value ? diskIo(node.value) : null)
const traffic = computed(() => node.value ? cycleUsage(node.value) : null)
const breakdown = computed(() => node.value ? trafficBreakdown(node.value) : [])
const upMs = computed(() => node.value && state.value?.online ? uptimeMs(node.value, snapshotUpdated.value) : null)
const runtime = computed(() => upMs.value !== null ? runtimeProgress(upMs.value / 1000) : null)
const probePreviewLimit = computed(() => Math.max(1, Math.floor(config.value.pingProbes || 3)))
const liveProbes = computed(() => node.value ? probeList(node.value) : [])
const expandLiveProbes = ref(false)
const shownLiveProbes = computed(() => expandLiveProbes.value ? liveProbes.value : liveProbes.value.slice(0, probePreviewLimit.value))

const showSwap = computed(() => {
  const s = swap.value
  return Boolean(s && ((s.total !== null && s.total > 0) || (s.used !== null && s.used > 0)))
})

const cpuParts = computed(() => {
  const c = cpu.value
  if (!c) return []
  return [
    { key: 'user', label: '用户', value: c.user, color: 'var(--green)' },
    { key: 'system', label: '系统', value: c.system, color: 'var(--blue)' },
    { key: 'iowait', label: 'IO等待', value: c.iowait, color: 'var(--yellow)' },
    { key: 'steal', label: '被抢占', value: c.steal, color: 'var(--red)' },
  ].filter((p): p is { key: string, label: string, value: number, color: string } => p.value !== null)
})

const cpuSegments = computed<BarSegment[]>(() => cpuParts.value.map(p => ({ value: p.value, color: p.color })))

function formatIpProbe(p: IpProbe | undefined): string {
  if (!p) return '—'
  const st = p.online === true ? '在线' : p.online === false ? '不可达' : '未知'
  return [st, p.reported_region, p.source].filter(Boolean).join(' · ')
}

const facts = computed(() => {
  const n = node.value
  if (!n) return []
  const pay = n.service_plan?.payment
  const tr = n.service_plan?.traffic
  const exp = paymentStatus(n, nowMs.value)
  const nextReset = tr ? nextCycleTime(tr.cycle, nowMs.value) : null
  const cpuModel = cpuName(n.host?.cpu?.model)
  const cores = n.host?.cpu?.logical_cores
  const cpuText = cpuModel && cores != null ? `${cpuModel} × ${cores}` : cpuModel || (cores != null ? `${cores} 核` : '—')
  const items: { k: string, v: string, title?: string }[] = [
    { k: '节点 ID', v: n.id },
    { k: '服务商', v: n.metadata?.provider || '—' },
    { k: '配置地区', v: n.metadata?.region || '—', title: 'metadata.region，与下方 IP 探测报告地区相互独立' },
    { k: '节点时区', v: formatTzOffset(n.metadata?.timezone_offset_ms), title: '影响流量桶与每日流量日界线；不叠加到付款/重置 offset_ms' },
    { k: '系统', v: osName(n.host?.platform?.os) || '—', title: n.host?.platform?.os ?? undefined },
    { k: '内核', v: n.host?.platform?.kernel || '—' },
    { k: '虚拟化', v: n.host?.platform?.virtualization || '—' },
    { k: 'CPU', v: cpuText, title: n.host?.cpu?.model ?? undefined },
    { k: '启动时间', v: formatDateTime(n.host?.platform?.boot_time) },
    { k: '本次运行', v: state.value?.online ? uptime(upMs.value) : '离线' },
    {
      k: '最近上报',
      v: n.client_timestamp ? `${ago(nowMs.value - n.client_timestamp)}（${formatDateTime(n.client_timestamp, true).slice(5)}）` : '—',
      title: 'client_timestamp 取自节点本地时钟，可能与服务端时间存在偏差',
    },
    { k: 'IPv4 探测', v: formatIpProbe(n.status?.network?.ip_probe?.ipv4), title: '快照中 IP 地址固定脱敏为 null' },
    { k: 'IPv6 探测', v: formatIpProbe(n.status?.network?.ip_probe?.ipv6), title: '快照中 IP 地址固定脱敏为 null' },
  ]
  if (config.value.showPrice && pay) {
    items.push({
      k: '付款计划',
      v: `${money(pay.price, pay.currency)} · ${paymentPeriodLabel(pay.cycle.period)} · ${pay.auto_renew ? '自动续费' : '手动续费'}`,
    })
  }
  if (pay) {
    items.push({
      k: pay.cycle.period === 'one_time' ? '到期时刻' : '下次付款',
      v: exp ? `${formatDateTime(exp.atMs)}（${exp.reminderLabel}）` : paymentPeriodLabel(pay.cycle.period),
      title: exp ? `精确 UTC：${formatUtcExact(exp.atMs)} · offset_ms=${pay.cycle.offset_ms ?? 0}` : undefined,
    })
  }
  if (tr) {
    items.push({
      k: '流量计划',
      v: `${bytes(tr.limit_bytes)} / ${trafficPeriodLabel(tr.cycle.period)} · ${modeLabel(tr.accounting_mode)}`,
      title: modeLabel(tr.accounting_mode, true),
    })
    items.push({
      k: '下次重置',
      v: tr.cycle.period === 'one_time' ? '一次性（无重置）' : nextReset ? formatDateTime(nextReset) : '—',
      title: nextReset ? `精确 UTC：${formatUtcExact(nextReset)} · offset_ms=${tr.cycle.offset_ms ?? 0}` : undefined,
    })
  }
  return items
})

const CONN_KEYS: { key: keyof ConnectionCounts, label: string }[] = [
  { key: 'tcp', label: 'TCP' },
  { key: 'udp', label: 'UDP' },
  { key: 'time_wait', label: 'TIME_WAIT' },
  { key: 'raw', label: 'RAW' },
]

// ---- History controls & section filter ----

type SectionTab = 'all' | 'traffic' | 'resources' | 'probes' | 'availability'
const section = ref<SectionTab>('all')
const showSection = (name: Exclude<SectionTab, 'all'>) => section.value === 'all' || section.value === name

const resHours = ref<number>(Number(config.value.defaultRange) || 6)
const trafficHours = ref<number>(Number(config.value.defaultTrafficRange) || 24)
const dailyHours = ref<number>(Number(config.value.defaultDailyTrafficRange) || 720)
const availDays = ref<number>(config.value.defaultAvailabilityDays || 30)

const trafficMode = ref<'step' | 'bar' | 'cum'>('step')
const dailyMode = ref<'bar' | 'step' | 'cum'>('bar')
const connSplit = ref(false)
const probeView = ref<'merged' | 'split'>('merged')
const showProbeBand = ref(true)
const expandProbeHistory = ref(false)

// Linked crosshair timestamp for resources/load/probes sharing `resHours`.
const syncTime = ref<number | null>(null)

// ---- 1. Availability history ----
const availData = shallowRef<HistoryEnvelope<AvailabilityData> | null>(null)
const availLoading = ref(false)
const availError = ref('')
let availAc: AbortController | undefined

async function loadAvailability() {
  availAc?.abort()
  const ac = availAc = new AbortController()
  availLoading.value = true
  availError.value = ''
  const range = makeRange(availDays.value * DAY_MS, MAX_SPAN_MS.availability)
  try {
    availData.value = await fetchAvailabilityHistory(props.id, range.from_ms, range.to_ms, ac.signal)
  }
  catch (err) {
    if (isAbortError(err)) return
    availData.value = null
    availError.value = err instanceof Error ? err.message : '可用率加载失败'
  }
  finally {
    if (availAc === ac) availLoading.value = false
  }
}

// ---- 2. Traffic (180s) history ----
const trafficData = shallowRef<HistoryEnvelope<TrafficHistoryData> | null>(null)
const trafficLoading = ref(false)
const trafficError = ref('')
let trafficAc: AbortController | undefined

async function loadTraffic() {
  trafficAc?.abort()
  const ac = trafficAc = new AbortController()
  trafficLoading.value = true
  trafficError.value = ''
  const range = makeRange(trafficHours.value * HOUR_MS, MAX_SPAN_MS.traffic)
  try {
    trafficData.value = await fetchTrafficHistory(props.id, range.from_ms, range.to_ms, ac.signal)
  }
  catch (err) {
    if (isAbortError(err)) return
    trafficData.value = null
    trafficError.value = err instanceof Error ? err.message : '流量历史加载失败'
  }
  finally {
    if (trafficAc === ac) trafficLoading.value = false
  }
}

// ---- 3. Daily traffic history ----
const dailyData = shallowRef<HistoryEnvelope<DailyTrafficData> | null>(null)
const dailyLoading = ref(false)
const dailyError = ref('')
let dailyAc: AbortController | undefined

async function loadDailyTraffic() {
  dailyAc?.abort()
  const ac = dailyAc = new AbortController()
  dailyLoading.value = true
  dailyError.value = ''
  const range = makeRange(dailyHours.value * HOUR_MS, MAX_SPAN_MS.trafficDays)
  try {
    dailyData.value = await fetchDailyTrafficHistory(props.id, range.from_ms, range.to_ms, ac.signal)
  }
  catch (err) {
    if (isAbortError(err)) return
    dailyData.value = null
    dailyError.value = err instanceof Error ? err.message : '每日流量加载失败'
  }
  finally {
    if (dailyAc === ac) dailyLoading.value = false
  }
}

// ---- 4. Resources & Load history ----
const resData = shallowRef<HistoryEnvelope<ResourceHistoryData> | null>(null)
const resLoading = ref(false)
const resError = ref('')
const loadData = shallowRef<{ periodMs: number, env: HistoryEnvelope<LoadHistoryData> }[]>([])
const loadLoading = ref(false)
const loadError = ref('')
let resAc: AbortController | undefined

const loadPeriodsKey = computed(() => loads.value.map(l => l.periodMs).join(','))

async function loadResourcesAndLoad() {
  resAc?.abort()
  const ac = resAc = new AbortController()
  const span = resHours.value * HOUR_MS
  const resolution = resolutionForSpan(span)
  const range = makeRange(span, resolution === 60 ? MAX_SPAN_MS.minute : MAX_SPAN_MS.hour)

  resLoading.value = true
  resError.value = ''
  const resTask = fetchResourceHistory(props.id, range.from_ms, range.to_ms, resolution, ac.signal)
    .then((env) => { resData.value = env })
    .catch((err) => {
      if (isAbortError(err)) return
      resData.value = null
      resError.value = err instanceof Error ? err.message : '资源历史加载失败'
    })
    .finally(() => { if (resAc === ac) resLoading.value = false })

  const periods = loads.value.map(l => l.periodMs)
  loadError.value = ''
  if (!periods.length) {
    loadData.value = []
    loadLoading.value = false
    await resTask
    return
  }
  loadLoading.value = true
  const loadTask = Promise.allSettled(
    periods.map(p => fetchLoadHistory(props.id, range.from_ms, range.to_ms, resolution, p, ac.signal)),
  ).then((results) => {
    if (ac.signal.aborted) return
    const ok: { periodMs: number, env: HistoryEnvelope<LoadHistoryData> }[] = []
    let firstErr: unknown = null
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') ok.push({ periodMs: periods[i]!, env: r.value })
      else if (!isAbortError(r.reason) && !firstErr) firstErr = r.reason
    })
    loadData.value = ok
    if (!ok.length && firstErr) {
      loadError.value = firstErr instanceof Error ? firstErr.message : '负载历史加载失败'
    }
  }).finally(() => { if (resAc === ac) loadLoading.value = false })

  await Promise.all([resTask, loadTask])
}

// ---- 5. Probe history (lazy expand beyond probePreviewLimit, per-target 404 aware) ----
type ProbeResult =
  | { status: 'loading' }
  | { status: 'ok', env: HistoryEnvelope<ProbeHistoryData> }
  | { status: 'not_found' }
  | { status: 'error', message: string }

const allTargets = computed(() => node.value ? probeTargets(node.value) : [])
const activeTargets = computed(() => expandProbeHistory.value ? allTargets.value : allTargets.value.slice(0, probePreviewLimit.value))
const targetsKey = computed(() => activeTargets.value.join('\0'))
const probeResults = shallowRef<Map<string, ProbeResult>>(new Map())
const hiddenProbes = ref<Set<string>>(new Set())
let probeAc: AbortController | undefined

async function loadProbes() {
  probeAc?.abort()
  const ac = probeAc = new AbortController()
  const targets = activeTargets.value
  if (!targets.length) {
    probeResults.value = new Map()
    return
  }
  const span = resHours.value * HOUR_MS
  const resolution = resolutionForSpan(span)
  const range = makeRange(span, resolution === 60 ? MAX_SPAN_MS.minute : MAX_SPAN_MS.hour)

  const initial = new Map<string, ProbeResult>()
  for (const t of targets) initial.set(t, { status: 'loading' })
  probeResults.value = initial

  await Promise.all(targets.map(async (target) => {
    try {
      const env = await fetchProbeHistory(props.id, target, range.from_ms, range.to_ms, resolution, ac.signal)
      if (ac.signal.aborted) return
      const next = new Map(probeResults.value)
      next.set(target, { status: 'ok', env })
      probeResults.value = next
    }
    catch (err) {
      if (isAbortError(err) || ac.signal.aborted) return
      const next = new Map(probeResults.value)
      if (err instanceof BlingApiError && err.status === 404) {
        next.set(target, { status: 'not_found' })
      }
      else {
        next.set(target, { status: 'error', message: err instanceof Error ? err.message : '加载失败' })
      }
      probeResults.value = next
    }
  }))
}

function reloadAllHistory() {
  void loadAvailability()
  void loadTraffic()
  void loadDailyTraffic()
  void loadResourcesAndLoad()
  void loadProbes()
}

watch(() => props.id, (id) => {
  hiddenProbes.value = new Set()
  expandLiveProbes.value = false
  expandProbeHistory.value = false
  syncTime.value = null
  void ensureSingleNode(id)
  reloadAllHistory()
}, { immediate: true })

watch(availDays, () => { void loadAvailability() })
watch(trafficHours, () => { void loadTraffic() })
watch(dailyHours, () => { void loadDailyTraffic() })
watch([resHours, loadPeriodsKey], () => { void loadResourcesAndLoad() })
watch([resHours, targetsKey], () => { void loadProbes() })

const timer = setInterval(() => {
  if (!document.hidden) reloadAllHistory()
}, 60_000)

const onVisible = () => {
  if (document.hidden) {
    availAc?.abort()
    trafficAc?.abort()
    dailyAc?.abort()
    resAc?.abort()
    probeAc?.abort()
  }
  else {
    reloadAllHistory()
  }
}
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => {
  clearInterval(timer)
  singleAc?.abort()
  availAc?.abort()
  trafficAc?.abort()
  dailyAc?.abort()
  resAc?.abort()
  probeAc?.abort()
  document.removeEventListener('visibilitychange', onVisible)
})

// ---- Chart series builders ----

const fmtPct = (v: number) => `${Number(v.toFixed(1))}%`
const fmtPctAxis = (v: number) => `${Math.round(v)}%`
const fmtRate = (v: number) => rate(v)
const fmtRateAxis = (v: number) => rate(v).replace('.0', '')
const fmtCount = (v: number) => String(Math.round(v))
const fmtLoad = (v: number) => v.toFixed(2)
const fmtMs = (v: number) => `${Number(v.toFixed(1))}ms`
const fmtMsAxis = (v: number) => `${Math.round(v)}ms`
const fmtMiB = (v: number) => formatMiB(v, false)
const fmtMiBAxis = (v: number) => formatMiB(v, true)

const resAligned = computed(() => {
  const env = resData.value
  if (!env) return null
  return alignTimeSeries(env.data.points, env.data.interval_seconds, env.meta)
})
const resTicks = computed(() => resAligned.value ? timeTicks(resAligned.value.fromMs, resAligned.value.toMs, 5) : [])
const resXFmt = computed(() => clockFor(resHours.value))
const resTickFmt = computed(() => tickClock(resTicks.value, resHours.value))
const resStepLabel = computed(() => resolutionForSpan(resHours.value * HOUR_MS) === 60 ? '1 分钟桶' : '1 小时桶')

const cpuChart = computed(() => {
  const pts = resAligned.value?.points ?? []
  const values = pts.map(p => p?.cpu_percent ?? null)
  const max = Math.max(0, ...values.filter((v): v is number => v !== null))
  return { series: [{ name: 'CPU', color: '--green', values }], top: axisTop(max, 20, 10, 100) }
})

const memChart = computed(() => ({
  series: [{ name: '内存', color: '--blue', values: (resAligned.value?.points ?? []).map(p => p?.memory_percent ?? null) }],
  top: 100,
}))

const diskChart = computed(() => ({
  series: [{ name: '磁盘', color: '--yellow', values: (resAligned.value?.points ?? []).map(p => p?.disk_percent ?? null) }],
  top: 100,
}))

const netChart = computed(() => {
  const pts = resAligned.value?.points ?? []
  const rx = pts.map(p => p?.rx_bytes_per_second ?? null)
  const tx = pts.map(p => p?.tx_bytes_per_second ?? null)
  const max = Math.max(0, ...rx.filter((v): v is number => v !== null), ...tx.filter((v): v is number => v !== null))
  return {
    series: [
      { name: '接收 RX', color: '--green', values: rx },
      { name: '发送 TX', color: '--blue', values: tx },
    ],
    top: axisTop(max, 1024 * 16, 1024),
  }
})

const connChart = computed(() => {
  const pts = resAligned.value?.points ?? []
  const add = (a: number | null | undefined, b: number | null | undefined) =>
    a == null && b == null ? null : (a ?? 0) + (b ?? 0)
  const series: Series[] = connSplit.value
    ? [
        { name: 'IPv4 TCP', color: '--green', values: pts.map(p => p?.ipv4_tcp ?? null) },
        { name: 'IPv6 TCP', color: '--purple', values: pts.map(p => p?.ipv6_tcp ?? null) },
        { name: 'IPv4 UDP', color: '--blue', values: pts.map(p => p?.ipv4_udp ?? null) },
        { name: 'IPv6 UDP', color: '--yellow', values: pts.map(p => p?.ipv6_udp ?? null) },
      ]
    : [
        { name: 'TCP (v4+v6)', color: '--green', values: pts.map(p => p ? add(p.ipv4_tcp, p.ipv6_tcp) : null) },
        { name: 'UDP (v4+v6)', color: '--blue', values: pts.map(p => p ? add(p.ipv4_udp, p.ipv6_udp) : null) },
      ]
  const max = Math.max(0, ...series.flatMap(s => s.values.filter((v): v is number => v !== null)))
  return { series, top: axisTop(max, 20) }
})

const taskChart = computed(() => {
  const pts = resAligned.value?.points ?? []
  const procs = pts.map(p => p?.processes ?? null)
  const threads = pts.map(p => p?.threads ?? null)
  const max = Math.max(0, ...procs.filter((v): v is number => v !== null), ...threads.filter((v): v is number => v !== null))
  return {
    series: [
      { name: '进程', color: '--yellow', values: procs },
      { name: '线程', color: '--purple', values: threads },
    ],
    top: axisTop(max, 20),
  }
})

const LOAD_COLORS = ['--green', '--blue', '--yellow', '--purple', '--red'] as const
const loadChart = computed(() => {
  const items = loadData.value
  const first = items[0]
  if (!first) return null
  const baseMeta = first.env.meta
  const step = first.env.data.interval_seconds
  let observed = 0
  let times: number[] = []
  const series: Series[] = items.map((item, i) => {
    const aligned = alignTimeSeries(item.env.data.points, step, baseMeta)
    if (!times.length) times = aligned.times
    observed = Math.max(observed, aligned.observedCount)
    return {
      name: formatWindow(item.periodMs, true),
      color: LOAD_COLORS[i % LOAD_COLORS.length]!,
      values: aligned.points.map(p => p?.load ?? null),
    }
  })
  const max = Math.max(0, ...series.flatMap(s => s.values.filter((v): v is number => v !== null)))
  const ticks = timeTicks(baseMeta.from_ms, baseMeta.to_ms, 5)
  return {
    times,
    fromMs: baseMeta.from_ms,
    toMs: baseMeta.to_ms,
    stepMs: step * 1000,
    observed,
    series,
    top: axisTop(max, 1),
    ticks,
    tickFmt: tickClock(ticks, resHours.value),
  }
})

// ---- Traffic charts (180s + daily) ----
function buildTrafficView(
  rxRaw: (number | null)[],
  txRaw: (number | null)[],
  mode: 'step' | 'bar' | 'cum',
) {
  let sumRx = 0
  let sumTx = 0
  let peak = 0
  for (let i = 0; i < rxRaw.length; i++) {
    const r = rxRaw[i]
    const t = txRaw[i]
    if (r !== null && r !== undefined) sumRx += r
    if (t !== null && t !== undefined) sumTx += t
    if (r != null || t != null) peak = Math.max(peak, (r ?? 0) + (t ?? 0))
  }
  const rx = mode === 'cum' ? cumulativeObserved(rxRaw) : rxRaw
  const tx = mode === 'cum' ? cumulativeObserved(txRaw) : txRaw
  const max = mode === 'bar'
    ? Math.max(0, ...rx.map((r, i) => (r ?? 0) + (tx[i] ?? 0)))
    : Math.max(0, ...rx.filter((v): v is number => v !== null), ...tx.filter((v): v is number => v !== null))
  return {
    series: [
      { name: mode === 'cum' ? '累计接收' : '接收 RX', color: '--green', values: rx },
      { name: mode === 'cum' ? '累计发送' : '发送 TX', color: '--blue', values: tx },
    ] as Series[],
    top: axisTop(max, 1, max >= 1024 ? 1024 : 10),
    sumRx,
    sumTx,
    peak,
  }
}

const trafficChart = computed(() => {
  const env = trafficData.value
  if (!env) return null
  const aligned = alignTimeSeries(env.data.points, env.data.interval_seconds || 180, env.meta)
  const rx = aligned.points.map(p => p?.rx_mib ?? null)
  const tx = aligned.points.map(p => p?.tx_mib ?? null)
  const view = buildTrafficView(rx, tx, trafficMode.value)
  const ticks = timeTicks(aligned.fromMs, aligned.toMs, 5)
  return {
    aligned,
    ...view,
    ticks,
    xFmt: clockFor(trafficHours.value),
    tickFmt: tickClock(ticks, trafficHours.value),
  }
})

const dailyChart = computed(() => {
  const env = dailyData.value
  if (!env) return null
  const tz = node.value?.metadata?.timezone_offset_ms ?? 0
  const aligned = alignDailySeries(env.data.points, env.meta, tz)
  const rx = aligned.points.map(p => p?.rx_mib ?? null)
  const tx = aligned.points.map(p => p?.tx_mib ?? null)
  const view = buildTrafficView(rx, tx, dailyMode.value)
  // `aligned.toMs` is the exclusive end of the last day bucket; keep ticks on actual included days.
  const ticks = timeTicks(aligned.fromMs, Math.max(aligned.fromMs, aligned.toMs - DAY_MS), 5, true)
  return {
    aligned,
    ...view,
    ticks,
  }
})

// ---- Probe charts ----
const PING_COLORS = ['--green', '--blue', '--yellow', '--purple', '--red'] as const

function toggleProbe(target: string) {
  const next = new Set(hiddenProbes.value)
  if (!next.delete(target)) next.add(target)
  hiddenProbes.value = next
}

function soloProbe(target: string) {
  const okTargets = mergedProbes.value.entries.filter(e => e.status === 'ok').map(e => e.target)
  const isSolo = okTargets.every(t => t === target || hiddenProbes.value.has(t)) && !hiddenProbes.value.has(target)
  hiddenProbes.value = new Set(isSolo ? [] : okTargets.filter(t => t !== target))
}

const mergedProbes = computed(() => {
  const targets = activeTargets.value
  const firstOk = targets
    .map(t => probeResults.value.get(t))
    .find((r): r is { status: 'ok', env: HistoryEnvelope<ProbeHistoryData> } => r?.status === 'ok')
  const meta = firstOk?.env.meta ?? null
  const stepSec = firstOk?.env.data.interval_seconds ?? resolutionForSpan(resHours.value * HOUR_MS)
  const baseAligned = meta ? alignTimeSeries([], stepSec, meta) : null

  const entries = targets.map((target, i) => {
    const color = PING_COLORS[i % PING_COLORS.length]!
    const res = probeResults.value.get(target) ?? { status: 'loading' as const }
    if (res.status !== 'ok' || !meta) {
      return {
        target,
        color,
        status: res.status,
        error: res.status === 'error' ? res.message : '',
        values: [] as (number | null)[],
        min: [] as (number | null)[],
        max: [] as (number | null)[],
        notes: [] as (string | null)[],
        lossValues: [] as (number | null)[],
        avg: null as number | null,
        avgLoss: null as number | null,
        avgStd: null as number | null,
        observed: 0,
      }
    }
    const aligned = alignTimeSeries(res.env.data.points, stepSec, meta)
    const values = aligned.points.map(p => p?.latency_ms ?? null)
    const min = aligned.points.map(p => p?.min_latency_ms ?? null)
    const max = aligned.points.map(p => p?.max_latency_ms ?? null)
    const notes = aligned.points.map((p) => {
      if (!p) return null
      if (p.latency_ms === null && p.packet_loss_percent === 100) return '100% 丢包'
      const bits: string[] = []
      if (p.min_latency_ms !== null && p.max_latency_ms !== null) {
        bits.push(`${Math.round(p.min_latency_ms)}–${Math.round(p.max_latency_ms)}ms`)
      }
      if (p.latency_variance_ms2 !== null && p.latency_variance_ms2 >= 0) {
        bits.push(`σ${Math.sqrt(p.latency_variance_ms2).toFixed(1)}`)
      }
      return bits.length ? `(${bits.join(' ')})` : null
    })
    const lossValues = aligned.points.map(p =>
      p && typeof p.packet_loss_percent === 'number' && Number.isFinite(p.packet_loss_percent)
        ? Math.min(100, Math.max(0, p.packet_loss_percent))
        : null)
    const okLat = values.filter((v): v is number => v !== null)
    const okLoss = lossValues.filter((v): v is number => v !== null)
    const okStd = aligned.points
      .map(p => p?.latency_variance_ms2)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
      .map(Math.sqrt)
    return {
      target,
      color,
      status: 'ok' as const,
      error: '',
      values,
      min,
      max,
      notes,
      lossValues,
      avg: okLat.length ? okLat.reduce((a, b) => a + b, 0) / okLat.length : null,
      avgLoss: okLoss.length ? okLoss.reduce((a, b) => a + b, 0) / okLoss.length : null,
      avgStd: okStd.length ? okStd.reduce((a, b) => a + b, 0) / okStd.length : null,
      observed: aligned.observedCount,
    }
  })

  const shown = entries.filter(e => e.status === 'ok' && !hiddenProbes.value.has(e.target))
  const bands: ChartBand[] = showProbeBand.value
    ? shown.map(e => ({ min: e.min, max: e.max, color: e.color }))
    : []
  const maxLat = Math.max(
    0,
    ...shown.flatMap(e => [
      ...e.values.filter((v): v is number => v !== null),
      ...(showProbeBand.value ? e.max.filter((v): v is number => v !== null) : []),
    ]),
  )
  const ticks = meta ? timeTicks(meta.from_ms, meta.to_ms, 5) : []
  return {
    entries,
    shown,
    bands,
    times: baseAligned?.times ?? [],
    fromMs: meta?.from_ms ?? 0,
    toMs: meta?.to_ms ?? 1,
    stepMs: stepSec * 1000,
    top: axisTop(maxLat, 50),
    ticks,
    tickFmt: tickClock(ticks, resHours.value),
    hasAnyOk: Boolean(firstOk),
    hasAnyObserved: entries.some(e => e.observed > 0),
    anyLoading: entries.some(e => e.status === 'loading'),
    allError: entries.length > 0 && entries.every(e => e.status === 'error') ? entries[0]!.error : '',
  }
})

const mergedLatencySeries = computed<Series[]>(() =>
  mergedProbes.value.shown.map(e => ({ name: e.target, color: e.color, values: e.values, notes: e.notes })))

const mergedLossSeries = computed<Series[]>(() =>
  mergedProbes.value.shown.map(e => ({ name: e.target, color: e.color, values: e.lossValues })))

const singleProbeTop = (e: { values: (number | null)[], max: (number | null)[] }) =>
  axisTop(Math.max(0, ...e.values.filter((v): v is number => v !== null), ...e.max.filter((v): v is number => v !== null)), 40)
</script>

<template>
  <div class="detail">
    <div class="top-actions">
      <RouterLink to="/" class="btn"><PixelIcon name="back" :size="14" />返回</RouterLink>
      <span class="grow" />
      <button v-if="node" class="btn" type="button" @click="reloadAllHistory">
        <PixelIcon name="refresh" :size="14" />刷新历史
      </button>
    </div>

    <p v-if="!node && (singleLoading || !hasFullSnapshot) && !singleError" class="box skeleton ghost" />
    <div v-else-if="!node" class="empty box">
      <span class="display">404</span>
      <span>{{ singleError || '节点不存在或已注销' }}</span>
      <span class="muted num">ID: {{ id }}</span>
    </div>

    <template v-else>
      <!-- Hero card: preserves Theme-Pixel's 2-column live-meters + facts layout -->
      <section class="head box">
        <div class="title">
          <PixelOsLogo :os="node.host?.platform?.os ?? ''" :online="Boolean(state?.online)" />
          <i class="dot" :class="{ on: state?.online }" :title="state?.label" />
          <h1>{{ displayName(node) }}</h1>
          <span
            v-if="state"
            class="status display"
            :class="{ connected: state.online, single: state.stack === 'v4' || state.stack === 'v6' }"
            :title="state.label"
          >{{ state.badge }}</span>
          <PixelFlag v-if="loc" :region="loc.text" :title="loc.sourceLabel" :inferred="!loc.configured" />
          <span v-if="node.metadata?.provider" class="badge">{{ node.metadata.provider }}</span>
          <span v-if="runtime" class="badge display level num" title="本次启动运行等级（每 24 小时升一级）">LV.{{ runtime.label }}</span>
        </div>

        <NodeTags :node="node" class="remark" />

        <div class="live">
          <div class="meter">
            <span class="display">CPU</span>
            <PixelBar :value="cpu?.total ?? null" :cells="20" :segments="cpuSegments" />
            <span class="num">{{ pct(cpu?.total) }}</span>
          </div>
          <div v-if="cpuParts.length" class="cpu-legend muted num">
            <span v-for="p in cpuParts" :key="p.key">
              <i :style="{ background: p.color }" />{{ p.label }} {{ p.value.toFixed(1) }}%
            </span>
          </div>

          <div class="meter">
            <span class="display">RAM</span>
            <PixelBar :value="mem?.percent ?? null" :cells="20" />
            <span class="num">{{ pair(mem?.used, mem?.total) }}</span>
          </div>

          <div v-if="showSwap" class="meter">
            <span class="display">SWP</span>
            <PixelBar :value="swap?.percent ?? null" :cells="20" />
            <span class="num">{{ pair(swap?.used, swap?.total) }}</span>
          </div>

          <div class="meter">
            <span class="display">DSK</span>
            <PixelBar :value="disk?.percent ?? null" :cells="20" />
            <span class="num">{{ pair(disk?.used, disk?.total) }}</span>
          </div>

          <div
            v-if="traffic && traffic.limit !== null"
            class="meter"
            :title="`${traffic.label} ↓${bytes(traffic.rx)} ↑${bytes(traffic.tx)} · ${modeLabel(traffic.mode, true)}`"
          >
            <span class="display">NET</span>
            <PixelBar
              :value="traffic.percent"
              :cells="20"
              :color="traffic.percent !== null && traffic.percent >= 90 ? 'var(--red)' : 'var(--purple)'"
            />
            <span class="num">{{ pair(traffic.used, traffic.limit) }}</span>
          </div>
          <div v-else-if="traffic" class="meter net">
            <span class="display">NET</span>
            <span class="num muted">
              {{ traffic.label }} ↓{{ bytes(traffic.rx) }} ↑{{ bytes(traffic.tx) }}
              <template v-if="traffic.planUnmatched && traffic.planLimit !== null">
                （套餐 {{ bytes(traffic.planLimit) }}/{{ trafficPeriodLabel(traffic.planPeriod) }}，无对应周期快照）
              </template>
            </span>
          </div>

          <div class="meter net">
            <span class="display">SPD</span>
            <span class="num">
              <PixelIcon name="down" :size="12" class="rx" />{{ rate(speed?.rx) }}
              <PixelIcon name="up" :size="12" class="tx" />{{ rate(speed?.tx) }}
            </span>
          </div>

          <div class="meter net">
            <span class="display">I/O</span>
            <span class="num muted">
              读 {{ rate(io?.read) }} <span class="sep">·</span> 写 {{ rate(io?.write) }}
            </span>
          </div>

          <div class="mini-stats num">
            <div v-for="l in loads" :key="l.periodMs" class="mini-stat">
              <span class="muted">负载 {{ formatWindow(l.periodMs) }}</span>
              <b>{{ formatLoad(l.value) }}</b>
            </div>
            <div class="mini-stat">
              <span class="muted">进程</span>
              <b>{{ tasks?.processes ?? '—' }}</b>
            </div>
            <div class="mini-stat">
              <span class="muted">线程</span>
              <b>{{ tasks?.threads ?? '—' }}</b>
            </div>
          </div>
        </div>

        <dl class="facts">
          <div v-for="item in facts" :key="item.k" :title="item.title">
            <dt class="muted">{{ item.k }}</dt>
            <dd class="num">{{ item.v }}</dd>
          </div>
        </dl>
      </section>

      <!-- Bling-specific realtime breakdown: multi-period traffic + IPv4/IPv6 connections -->
      <div class="sub-grid">
        <section class="box panel">
          <div class="panel-head">
            <h2><span class="display">TRAFFIC</span> · 多周期流量明细</h2>
            <span v-if="traffic?.limit !== null" class="muted">口径：{{ modeLabel(traffic?.mode) }}</span>
          </div>
          <div class="table-wrap">
            <table class="kv-table num">
              <thead>
                <tr><th>周期</th><th>↓ 接收</th><th>↑ 发送</th><th>合计</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in breakdown" :key="r.key" :class="{ primary: r.primary }" :title="r.hint">
                  <td>{{ r.label }}<span v-if="r.primary" class="cur-mark"> *</span></td>
                  <td class="rx-text">{{ bytes(r.rx) }}</td>
                  <td class="tx-text">{{ bytes(r.tx) }}</td>
                  <td>{{ bytes(r.sum) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="panel-note muted">任一累计或周期起点读数为 null 时显示「—」（未知），不按 0 计算。* 为当前主展示周期。</p>
        </section>

        <section class="box panel">
          <div class="panel-head">
            <h2><span class="display">SOCKETS</span> · 实时连接数</h2>
            <span class="muted">IPv4 / IPv6</span>
          </div>
          <div class="table-wrap">
            <table class="kv-table num">
              <thead>
                <tr><th>类型</th><th>IPv4</th><th>IPv6</th><th>合计</th></tr>
              </thead>
              <tbody>
                <tr v-for="c in CONN_KEYS" :key="c.key">
                  <td class="display">{{ c.label }}</td>
                  <td>{{ node.status?.connections?.ipv4?.[c.key] ?? '—' }}</td>
                  <td>{{ node.status?.connections?.ipv6?.[c.key] ?? '—' }}</td>
                  <td>{{ sumConn(node, c.key) ?? '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="liveProbes.length" class="live-probes">
            <div class="panel-head sub-head">
              <h3>实时探测（{{ liveProbes.length }}）</h3>
              <button v-if="liveProbes.length > probePreviewLimit" class="btn sm" type="button" @click="expandLiveProbes = !expandLiveProbes">
                {{ expandLiveProbes ? '收起' : `展开全部 ${liveProbes.length}` }}
              </button>
            </div>
            <div class="probe-cards">
              <div v-for="p in shownLiveProbes" :key="p.target" class="probe-card">
                <div class="pc-top">
                  <span class="pc-name" :title="p.target">{{ p.target }}</span>
                  <span class="num" :style="{ color: latencyColor(p.avg, p.count > 0 && p.ok === 0) }">
                    {{ p.avg !== null ? formatMs(p.avg, 1) : p.count > 0 ? '超时' : '—' }}
                  </span>
                </div>
                <div class="pc-meta muted num">
                  <span>范围 {{ p.min !== null && p.max !== null ? `${Math.round(p.min)}–${Math.round(p.max)}ms` : '—' }}</span>
                  <span :title="p.variance !== null ? `总体方差 ${p.variance} ms²` : undefined">σ {{ p.stddev !== null ? `${p.stddev.toFixed(1)}ms` : '—' }}</span>
                  <span :class="`loss-${p.tone}`">丢包 {{ formatLoss(p.loss) }} ({{ p.lost }}/{{ p.count }})</span>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="panel-note muted">该节点当前未配置实时探测目标。</p>
        </section>
      </div>

      <!-- History section filter tabs -->
      <div class="section-tabs" role="group" aria-label="历史图表分类">
        <button class="btn" type="button" :aria-pressed="section === 'all'" @click="section = 'all'">全部历史</button>
        <button class="btn" type="button" :aria-pressed="section === 'traffic'" @click="section = 'traffic'">流量趋势</button>
        <button class="btn" type="button" :aria-pressed="section === 'resources'" @click="section = 'resources'">资源与负载</button>
        <button class="btn" type="button" :aria-pressed="section === 'probes'" @click="section = 'probes'">网络探测</button>
        <button class="btn" type="button" :aria-pressed="section === 'availability'" @click="section = 'availability'">在线可用率</button>
      </div>

      <!-- 1. Availability (UTC completed days, max 90D) -->
      <section v-if="showSection('availability')" class="box panel">
        <div class="panel-head">
          <h2><span class="display">AVAILABILITY</span> · 在线可用率</h2>
          <div class="btn-row">
            <button
              v-for="r in AVAILABILITY_RANGES"
              :key="r.days"
              class="btn sm display"
              type="button"
              :aria-pressed="availDays === r.days"
              @click="availDays = r.days"
            >{{ r.label }}</button>
          </div>
        </div>
        <div v-if="availLoading && !availData" class="skeleton chart-skel-sm" />
        <p v-else-if="availError" class="state-msg err">{{ availError }}</p>
        <PixelAvailability v-else-if="availData?.data.points.length" :points="availData.data.points" />
        <p v-else class="state-msg muted">所选范围内暂无已结束的 UTC 自然日可用率记录。</p>
      </section>

      <!-- 2. Traffic Trend Charts (3-min buckets up to 3D + Daily up to 1Y) -->
      <div v-if="showSection('traffic')" class="charts">
        <section class="box panel">
          <div class="panel-head">
            <div>
              <h2><span class="display">TRAFFIC</span> · 流量趋势（3 分钟）</h2>
            </div>
            <div class="btn-row">
              <button
                v-for="r in TRAFFIC_RANGES"
                :key="r.hours"
                class="btn sm display"
                type="button"
                :aria-pressed="trafficHours === r.hours"
                @click="trafficHours = r.hours"
              >{{ r.label }}</button>
              <span class="divider" aria-hidden="true" />
              <button class="btn sm" type="button" :aria-pressed="trafficMode === 'step'" @click="trafficMode = 'step'">曲线</button>
              <button class="btn sm" type="button" :aria-pressed="trafficMode === 'bar'" @click="trafficMode = 'bar'">柱状</button>
              <button class="btn sm" type="button" :aria-pressed="trafficMode === 'cum'" @click="trafficMode = 'cum'">累计</button>
            </div>
          </div>
          <div v-if="trafficChart && trafficChart.aligned.observedCount > 0" class="chart-summary num muted">
            <span><i class="swatch" style="background: var(--green)" />接收 {{ formatMiB(trafficChart.sumRx) }}</span>
            <span><i class="swatch" style="background: var(--blue)" />发送 {{ formatMiB(trafficChart.sumTx) }}</span>
            <span>合计 {{ formatMiB(trafficChart.sumRx + trafficChart.sumTx) }}</span>
            <span>有效桶 {{ trafficChart.aligned.observedCount }}/{{ trafficChart.aligned.times.length }}</span>
          </div>
          <div v-if="trafficLoading && !trafficData" class="skeleton chart-skel" />
          <p v-else-if="trafficError" class="state-msg err">{{ trafficError }}</p>
          <PixelChart
            v-else-if="trafficChart && trafficChart.aligned.observedCount > 0"
            :times="trafficChart.aligned.times"
            :domain-from="trafficChart.aligned.fromMs"
            :domain-to="trafficChart.aligned.toMs"
            :step-ms="trafficChart.aligned.stepMs"
            :series="trafficChart.series"
            :top="trafficChart.top"
            :mode="trafficMode === 'bar' ? 'bar' : 'step'"
            :stacked="trafficMode === 'bar'"
            :fill="trafficMode !== 'bar'"
            :format="fmtMiB"
            :y-format="fmtMiBAxis"
            :x-format="trafficChart.xFmt"
            :tick-format="trafficChart.tickFmt"
            :ticks="trafficChart.ticks"
            :height="180"
            aria-label="3 分钟分桶流量趋势图"
          />
          <p v-else class="state-msg muted">该时间范围内暂无 3 分钟流量记录（无流量桶不补零）。</p>
          <p class="panel-note muted">固定 180 秒桶，单位 MiB（1 MiB = 1,048,576 B），缺失桶保留空缺；按节点日历偏移对齐。</p>
        </section>

        <section class="box panel">
          <div class="panel-head">
            <h2><span class="display">DAILY</span> · 每日流量</h2>
            <div class="btn-row">
              <button
                v-for="r in DAILY_TRAFFIC_RANGES"
                :key="r.hours"
                class="btn sm display"
                type="button"
                :aria-pressed="dailyHours === r.hours"
                @click="dailyHours = r.hours"
              >{{ r.label }}</button>
              <span class="divider" aria-hidden="true" />
              <button class="btn sm" type="button" :aria-pressed="dailyMode === 'bar'" @click="dailyMode = 'bar'">柱状</button>
              <button class="btn sm" type="button" :aria-pressed="dailyMode === 'step'" @click="dailyMode = 'step'">曲线</button>
              <button class="btn sm" type="button" :aria-pressed="dailyMode === 'cum'" @click="dailyMode = 'cum'">累计</button>
            </div>
          </div>
          <div v-if="dailyChart && dailyChart.aligned.observedCount > 0" class="chart-summary num muted">
            <span><i class="swatch" style="background: var(--green)" />接收 {{ formatMiB(dailyChart.sumRx) }}</span>
            <span><i class="swatch" style="background: var(--blue)" />发送 {{ formatMiB(dailyChart.sumTx) }}</span>
            <span>合计 {{ formatMiB(dailyChart.sumRx + dailyChart.sumTx) }}</span>
            <span>有记录 {{ dailyChart.aligned.observedCount }}/{{ dailyChart.aligned.times.length }} 天</span>
          </div>
          <div v-if="dailyLoading && !dailyData" class="skeleton chart-skel" />
          <p v-else-if="dailyError" class="state-msg err">{{ dailyError }}</p>
          <PixelChart
            v-else-if="dailyChart && dailyChart.aligned.observedCount > 0"
            :times="dailyChart.aligned.times"
            :domain-from="dailyChart.aligned.fromMs"
            :domain-to="dailyChart.aligned.toMs"
            :step-ms="dailyChart.aligned.stepMs"
            :series="dailyChart.series"
            :top="dailyChart.top"
            :mode="dailyMode === 'bar' ? 'bar' : 'step'"
            :stacked="dailyMode === 'bar'"
            :fill="dailyMode !== 'bar'"
            :format="fmtMiB"
            :y-format="fmtMiBAxis"
            :x-format="utcDayLabel"
            :tick-format="utcDayTick"
            :ticks="dailyChart.ticks"
            :height="180"
            aria-label="每日流量趋势图"
          />
          <p v-else class="state-msg muted">该时间范围内暂无每日流量记录。</p>
          <p class="panel-note muted">按节点保存的日历日汇总（时区 {{ formatTzOffset(node.metadata?.timezone_offset_ms) }}），可含当日已有记录。</p>
        </section>
      </div>

      <!-- Shared range bar for Resources / Load / Probes (max 24H@60s, 60D@3600s) -->
      <div v-if="showSection('resources') || showSection('probes')" class="ranges">
        <button
          v-for="r in RESOURCE_RANGES"
          :key="r.hours"
          class="btn display"
          type="button"
          :aria-pressed="resHours === r.hours"
          @click="resHours = r.hours"
        >{{ r.label }}</button>
        <span class="muted">{{ resStepLabel }} · 最长 60 天 · 悬停联动游标</span>
        <span v-if="resLoading || loadLoading || mergedProbes.anyLoading" class="muted display">LOADING…</span>
      </div>

      <!-- 3. Resources & Load charts -->
      <template v-if="showSection('resources')">
        <section v-if="resError" class="box panel">
          <h2 class="display">RESOURCES</h2>
          <p class="state-msg err">{{ resError }}</p>
        </section>
        <div v-else-if="resLoading && !resAligned" class="charts">
          <div v-for="i in 4" :key="i" class="box skeleton chart-skel" />
        </div>
        <div v-else class="charts">
          <template v-if="resAligned && resAligned.observedCount > 0">
            <section class="box panel">
              <div class="panel-head"><h2 class="display">CPU</h2><span class="muted">加权平均 %</span></div>
              <PixelChart
                v-model:sync-time="syncTime"
                :times="resAligned.times" :domain-from="resAligned.fromMs" :domain-to="resAligned.toMs" :step-ms="resAligned.stepMs"
                :series="cpuChart.series" :top="cpuChart.top" :format="fmtPct" :y-format="fmtPctAxis"
                :x-format="resXFmt" :tick-format="resTickFmt" :ticks="resTicks" aria-label="CPU 使用率历史"
              />
            </section>

            <section class="box panel">
              <div class="panel-head"><h2 class="display">MEMORY</h2><span class="muted">使用率 %</span></div>
              <PixelChart
                v-model:sync-time="syncTime"
                :times="resAligned.times" :domain-from="resAligned.fromMs" :domain-to="resAligned.toMs" :step-ms="resAligned.stepMs"
                :series="memChart.series" :top="memChart.top" :format="fmtPct" :y-format="fmtPctAxis"
                :x-format="resXFmt" :tick-format="resTickFmt" :ticks="resTicks" aria-label="内存使用率历史"
              />
            </section>

            <section class="box panel">
              <div class="panel-head"><h2 class="display">DISK</h2><span class="muted">使用率 %</span></div>
              <PixelChart
                v-model:sync-time="syncTime"
                :times="resAligned.times" :domain-from="resAligned.fromMs" :domain-to="resAligned.toMs" :step-ms="resAligned.stepMs"
                :series="diskChart.series" :top="diskChart.top" :format="fmtPct" :y-format="fmtPctAxis"
                :x-format="resXFmt" :tick-format="resTickFmt" :ticks="resTicks" aria-label="磁盘使用率历史"
              />
            </section>
          </template>
          <section v-else class="box panel wide">
            <h2 class="display">RESOURCES</h2>
            <p class="state-msg muted">该时间范围内暂无已结束的资源历史采样。</p>
          </section>

          <!-- Load average history (dynamic window_ms from snapshot) -->
          <section class="box panel" :class="{ wide: !(resAligned && resAligned.observedCount > 0) }">
            <div class="panel-head">
              <h2 class="display">LOAD</h2>
              <div v-if="loadChart" class="inline-legend muted">
                <span v-for="s in loadChart.series" :key="s.name"><i class="swatch" :style="{ background: `var(${s.color})` }" />{{ s.name }}</span>
              </div>
            </div>
            <p v-if="!loads.length" class="state-msg muted">该节点快照未上报负载窗口（status.resources.load 为空）。</p>
            <p v-else-if="loadError" class="state-msg err">{{ loadError }}</p>
            <PixelChart
              v-else-if="loadChart && loadChart.observed > 0"
              v-model:sync-time="syncTime"
              :times="loadChart.times" :domain-from="loadChart.fromMs" :domain-to="loadChart.toMs" :step-ms="loadChart.stepMs"
              :series="loadChart.series" :top="loadChart.top" :format="fmtLoad"
              :x-format="resXFmt" :tick-format="loadChart.tickFmt" :ticks="loadChart.ticks" :fill="false" aria-label="系统平均负载历史"
            />
            <div v-else-if="loadLoading" class="skeleton chart-skel" />
            <p v-else class="state-msg muted">该时间范围内暂无匹配的负载历史记录。</p>
          </section>

          <template v-if="resAligned && resAligned.observedCount > 0">
            <section class="box panel wide">
              <div class="panel-head">
                <h2 class="display">NETWORK</h2>
                <div class="inline-legend muted">
                  <span><i class="swatch" style="background: var(--green)" />接收 RX</span>
                  <span><i class="swatch" style="background: var(--blue)" />发送 TX</span>
                </div>
              </div>
              <PixelChart
                v-model:sync-time="syncTime"
                :times="resAligned.times" :domain-from="resAligned.fromMs" :domain-to="resAligned.toMs" :step-ms="resAligned.stepMs"
                :series="netChart.series" :top="netChart.top" :format="fmtRate" :y-format="fmtRateAxis"
                :x-format="resXFmt" :tick-format="resTickFmt" :ticks="resTicks" :fill="false" :height="170" aria-label="网络速率历史"
              />
            </section>

            <section class="box panel">
              <div class="panel-head">
                <h2 class="display">CONNECTIONS</h2>
                <div class="btn-row">
                  <button class="btn sm" type="button" :aria-pressed="!connSplit" @click="connSplit = false">合并</button>
                  <button class="btn sm" type="button" :aria-pressed="connSplit" @click="connSplit = true">分栈 v4/v6</button>
                </div>
              </div>
              <div class="inline-legend muted mb">
                <span v-for="s in connChart.series" :key="s.name"><i class="swatch" :style="{ background: `var(${s.color})` }" />{{ s.name }}</span>
              </div>
              <PixelChart
                v-model:sync-time="syncTime"
                :times="resAligned.times" :domain-from="resAligned.fromMs" :domain-to="resAligned.toMs" :step-ms="resAligned.stepMs"
                :series="connChart.series" :top="connChart.top" :format="fmtCount"
                :x-format="resXFmt" :tick-format="resTickFmt" :ticks="resTicks" :fill="false" aria-label="连接数历史"
              />
            </section>

            <section class="box panel">
              <div class="panel-head">
                <h2 class="display">TASKS</h2>
                <div class="inline-legend muted">
                  <span><i class="swatch" style="background: var(--yellow)" />进程</span>
                  <span><i class="swatch" style="background: var(--purple)" />线程</span>
                </div>
              </div>
              <PixelChart
                v-model:sync-time="syncTime"
                :times="resAligned.times" :domain-from="resAligned.fromMs" :domain-to="resAligned.toMs" :step-ms="resAligned.stepMs"
                :series="taskChart.series" :top="taskChart.top" :format="fmtCount"
                :x-format="resXFmt" :tick-format="resTickFmt" :ticks="resTicks" :fill="false" aria-label="进程与线程数历史"
              />
            </section>
          </template>
        </div>
      </template>

      <!-- 4. Probe latency & packet loss history -->
      <template v-if="showSection('probes')">
        <section v-if="!allTargets.length" class="box panel">
          <h2 class="display">PING</h2>
          <p class="state-msg muted">该节点没有探测目标。</p>
        </section>

        <template v-else>
          <section class="box panel">
            <div class="panel-head">
              <div class="ping-title">
                <h2 class="display">PING</h2>
                <button
                  v-if="probeView === 'merged' && hiddenProbes.size"
                  class="btn sm display"
                  type="button"
                  @click="hiddenProbes = new Set()"
                >ALL</button>
              </div>
              <div class="btn-row">
                <button
                  v-if="probeView === 'merged'"
                  class="btn sm"
                  type="button"
                  :aria-pressed="showProbeBand"
                  @click="showProbeBand = !showProbeBand"
                >最小-最大范围带</button>
                <button class="btn sm" type="button" :aria-pressed="probeView === 'merged'" @click="probeView = 'merged'">合并对比</button>
                <button class="btn sm" type="button" :aria-pressed="probeView === 'split'" @click="probeView = 'split'">逐线路</button>
              </div>
            </div>

            <p v-if="mergedProbes.allError" class="state-msg err">{{ mergedProbes.allError }}</p>

            <template v-else-if="probeView === 'merged'">
              <ul class="legend">
                <li v-for="e in mergedProbes.entries" :key="e.target">
                  <button
                    type="button"
                    class="probe-btn"
                    :class="{ off: hiddenProbes.has(e.target), disabled: e.status !== 'ok' }"
                    :disabled="e.status !== 'ok'"
                    :aria-pressed="e.status === 'ok' && !hiddenProbes.has(e.target)"
                    title="单击显示/隐藏 · 双击只看此线路"
                    @click="toggleProbe(e.target)"
                    @dblclick.prevent="soloProbe(e.target)"
                  >
                    <i class="swatch" :style="{ background: `var(${e.color})` }" />
                    <span>{{ e.target }}</span>
                    <span v-if="e.status === 'loading'" class="muted">加载中…</span>
                    <span v-else-if="e.status === 'not_found'" class="muted badge-note" title="新目标尚未写入历史库（HTTP 404）">尚无历史</span>
                    <span v-else-if="e.status === 'error'" class="err">{{ e.error }}</span>
                    <span v-else class="muted num">
                      {{ e.avg === null ? '—' : formatMs(e.avg, 1) }}
                      <template v-if="e.avgStd !== null"> · σ{{ e.avgStd.toFixed(1) }}</template>
                      · 丢包 {{ formatLoss(e.avgLoss) }}
                    </span>
                  </button>
                </li>
              </ul>

              <PixelChart
                v-if="mergedProbes.hasAnyOk && mergedProbes.hasAnyObserved"
                v-model:sync-time="syncTime"
                :times="mergedProbes.times"
                :domain-from="mergedProbes.fromMs"
                :domain-to="mergedProbes.toMs"
                :step-ms="mergedProbes.stepMs"
                :series="mergedLatencySeries"
                :bands="mergedProbes.bands"
                :top="mergedProbes.top"
                :format="fmtMs"
                :y-format="fmtMsAxis"
                :x-format="resXFmt"
                :tick-format="mergedProbes.tickFmt"
                :ticks="mergedProbes.ticks"
                :fill="false"
                :height="210"
                aria-label="多线路探测延迟历史"
              />
              <div v-else-if="mergedProbes.anyLoading" class="skeleton chart-skel" />
              <p v-else class="state-msg muted">所选时间范围内暂无探测延迟采样。</p>
            </template>

            <!-- Per-target split mode (latency + min-max band + loss sub-chart) -->
            <div v-else class="split-probes">
              <article v-for="e in mergedProbes.entries" :key="e.target" class="split-card">
                <header class="panel-head">
                  <h3><i class="swatch" :style="{ background: `var(${e.color})` }" />{{ e.target }}</h3>
                  <span v-if="e.status === 'ok'" class="muted num">
                    均值 {{ e.avg === null ? '—' : formatMs(e.avg, 1) }} · σ {{ e.avgStd === null ? '—' : `${e.avgStd.toFixed(1)}ms` }} · 丢包 {{ formatLoss(e.avgLoss) }}
                  </span>
                </header>
                <div v-if="e.status === 'loading'" class="skeleton chart-skel-sm" />
                <p v-else-if="e.status === 'not_found'" class="state-msg muted">新探测目标尚未写入历史库（HTTP 404）。</p>
                <p v-else-if="e.status === 'error'" class="state-msg err">{{ e.error }}</p>
                <p v-else-if="!e.observed" class="state-msg muted">该时段暂无采样。</p>
                <template v-else>
                  <PixelChart
                    v-model:sync-time="syncTime"
                    :times="mergedProbes.times" :domain-from="mergedProbes.fromMs" :domain-to="mergedProbes.toMs" :step-ms="mergedProbes.stepMs"
                    :series="[{ name: '平均延迟', color: e.color, values: e.values, notes: e.notes }]"
                    :bands="[{ min: e.min, max: e.max, color: e.color }]"
                    :top="singleProbeTop(e)" :format="fmtMs" :y-format="fmtMsAxis"
                    :x-format="resXFmt" :tick-format="mergedProbes.tickFmt" :ticks="mergedProbes.ticks"
                    :fill="false" :height="140"
                  />
                  <PixelChart
                    v-model:sync-time="syncTime"
                    class="loss-sub"
                    :times="mergedProbes.times" :domain-from="mergedProbes.fromMs" :domain-to="mergedProbes.toMs" :step-ms="mergedProbes.stepMs"
                    :series="[{ name: '丢包率', color: '--red', values: e.lossValues }]"
                    :top="100" :format="fmtPct" :y-format="fmtPctAxis"
                    :x-format="resXFmt" :tick-format="mergedProbes.tickFmt" :ticks="mergedProbes.ticks"
                    :fill="true" :height="76"
                  />
                </template>
              </article>
            </div>

            <div v-if="allTargets.length > probePreviewLimit" class="more-row">
              <button class="btn sm" type="button" @click="expandProbeHistory = !expandProbeHistory">
                {{ expandProbeHistory ? '收起多余探测目标' : `加载其余 ${allTargets.length - probePreviewLimit} 个探测目标` }}
              </button>
            </div>
          </section>

          <section v-if="probeView === 'merged' && !mergedProbes.allError && mergedProbes.hasAnyOk" class="box panel">
            <div class="panel-head">
              <h2><span class="display">LOSS</span> · 丢包率</h2>
              <span class="muted">与 PING 共用线路筛选 · 纵轴固定 0–100% · 全丢包桶延迟为空缺</span>
            </div>
            <PixelChart
              v-if="mergedProbes.hasAnyObserved"
              v-model:sync-time="syncTime"
              :times="mergedProbes.times"
              :domain-from="mergedProbes.fromMs"
              :domain-to="mergedProbes.toMs"
              :step-ms="mergedProbes.stepMs"
              :series="mergedLossSeries"
              :top="100"
              :format="fmtPct"
              :y-format="fmtPctAxis"
              :x-format="resXFmt"
              :tick-format="mergedProbes.tickFmt"
              :ticks="mergedProbes.ticks"
              :fill="false"
              :height="150"
              aria-label="多线路丢包率历史"
            />
            <p v-else class="state-msg muted">暂无丢包率历史数据。</p>
          </section>
        </template>
      </template>
    </template>
  </div>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding-top: 20px;
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.grow { flex: 1; }
.ghost { height: 280px; margin: 0; }

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 64px 20px;
  color: var(--muted);
}
.empty .display { font-size: 48px; color: var(--ink); }

.head {
  display: grid;
  gap: 14px;
  padding: 16px;
}

.title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}

h1 {
  margin: 0;
  font-size: 24px;
  font-weight: normal;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.status {
  padding: 0 5px;
  background: #bd332e;
  color: #fff;
  font-size: 11px;
  line-height: 18px;
}
.status.connected { background: var(--green); color: #101b13; }
.status.connected.single { background: var(--blue); color: #fff; }
:root.dark .status.connected.single { color: #0e1621; }
.level { color: var(--purple); }

.remark { margin-top: -4px; }

.live {
  display: grid;
  align-content: start;
  gap: 10px;
}

.meter {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
}
.meter > .num { min-width: 104px; text-align: right; }
.meter.net > .num {
  grid-column: 2 / 4;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  text-align: left;
}

.cpu-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: -4px 0 2px 46px;
  font-size: 12px;
}
.cpu-legend span { display: inline-flex; align-items: center; gap: 4px; }
.cpu-legend i { width: 8px; height: 8px; display: inline-block; }

.rx, .rx-text { color: var(--green); }
.tx { color: var(--blue); margin-left: 10px; }
.tx-text { color: var(--blue); }
.sep { margin: 0 4px; }

.mini-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 8px;
  border-top: 2px dashed var(--track);
}
.mini-stat {
  display: grid;
  gap: 2px;
  min-width: 72px;
  padding: 5px 8px;
  border: 2px solid var(--track);
  background: var(--bg);
}
.mini-stat b { font-weight: normal; font-size: 14px; }

.facts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 170px), 1fr));
  gap: 10px 18px;
  margin: 0;
  padding-top: 14px;
  border-top: 2px dashed var(--track);
  align-content: start;
}
.facts div { min-width: 0; }
dt { font-size: 12px; }
dd { margin: 0; overflow-wrap: anywhere; }

@media (min-width: 960px) {
  .head {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
    column-gap: 28px;
  }
  .title, .remark { grid-column: 1 / -1; }
  .facts {
    padding-top: 0;
    padding-left: 24px;
    border-top: 0;
    border-left: 2px dashed var(--track);
  }
}

.sub-grid,
.charts {
  display: grid;
  gap: 20px;
  grid-template-columns: minmax(0, 1fr);
}

@media (min-width: 920px) {
  .sub-grid,
  .charts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wide { grid-column: 1 / -1; }
}

.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 12px 14px 12px;
}

.charts > .panel > .chart {
  margin-top: auto;
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-bottom: 10px;
}

h2 {
  margin: 0;
  font-size: 15px;
  font-weight: normal;
}

h3 {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 13px;
  font-weight: normal;
}

.table-wrap { overflow-x: auto; }
.kv-table {
  width: 100%;
  border-collapse: collapse;
}
.kv-table th,
.kv-table td {
  padding: 5px 8px;
  text-align: right;
  white-space: nowrap;
  border-bottom: 1px dashed var(--track);
  font-weight: normal;
}
.kv-table th:first-child,
.kv-table td:first-child { text-align: left; }
.kv-table thead th {
  color: var(--muted);
  border-bottom: 2px solid var(--ink);
}
.kv-table tr.primary td {
  background: color-mix(in srgb, var(--purple) 10%, var(--panel));
}
.cur-mark { color: var(--purple); }

.panel-note {
  margin: 8px 0 0;
  font-size: 12px;
}

.live-probes {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 2px dashed var(--track);
}
.sub-head { margin-bottom: 8px; }
.probe-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: 8px;
}
.probe-card {
  padding: 6px 8px;
  border: 2px solid var(--track);
  background: var(--bg);
}
.pc-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.pc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin-top: 2px;
  font-size: 11px;
}
.loss-warn { color: var(--yellow); }
.loss-danger { color: var(--red); }

.section-tabs,
.ranges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.btn-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.divider {
  width: 2px;
  height: 16px;
  background: var(--track);
  margin: 0 2px;
}

.chart-summary,
.inline-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  font-size: 12px;
}
.chart-summary { margin-bottom: 8px; }
.inline-legend.mb { margin-bottom: 8px; }
.chart-summary span,
.inline-legend span { display: inline-flex; align-items: center; gap: 5px; }

.swatch {
  display: inline-block;
  width: 8px;
  height: 8px;
  flex: none;
}

.ping-title {
  display: flex;
  align-items: center;
  gap: 10px;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
}

.probe-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px;
  border: 2px solid transparent;
  background: transparent;
  cursor: pointer;
}
.probe-btn:hover:not(:disabled) { border-color: var(--track); background: var(--bg); }
.probe-btn.off { opacity: 0.4; text-decoration: line-through; }
.probe-btn.disabled { cursor: default; opacity: 0.7; }
.badge-note { border: 1px dashed var(--muted); padding: 0 4px; font-size: 11px; }

.split-probes {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 960px) {
  .split-probes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.split-card {
  padding: 10px 12px;
  border: 2px solid var(--track);
  background: var(--bg);
}
.loss-sub { margin-top: 8px; }

.more-row {
  display: flex;
  justify-content: center;
  margin-top: 12px;
}

.chart-skel { height: 170px; }
.chart-skel-sm { height: 64px; }

.state-msg {
  margin: 28px 0;
  text-align: center;
}
.err { color: var(--red); }
</style>

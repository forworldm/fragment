<script setup lang="ts">
import { computed } from 'vue'
import type { SparkEntry } from '@/api/pingSpark'
import type { BlingNode } from '@/api/types'
import { displayName, locationOf, onlineState, uptimeMs } from '@/domain/node'
import type { ProbeSummary } from '@/domain/probes'
import { cpuOf, diskIo, loadList, netRate, usageOf } from '@/domain/resources'
import { cycleUsage, paymentStatus, recentUsage } from '@/domain/traffic'
import {
  ago,
  bytes,
  formatDateTime,
  formatLoad,
  formatUtcExact,
  formatWindow,
  modeLabel,
  money,
  osName,
  pair,
  paymentPeriodLabel,
  pct,
  rate,
  trafficPeriodLabel,
  uptime,
} from '@/lib/format'
import { runtimeProgress } from '@/lib/runtime'
import NodeTags from './NodeTags.vue'
import PingRows from './PingRows.vue'
import PixelBar from './PixelBar.vue'
import PixelFlag from './PixelFlag.vue'
import PixelIcon from './PixelIcon.vue'
import PixelOsLogo from './PixelOsLogo.vue'

const props = defineProps<{
  node: BlingNode
  discoveryOnline?: boolean
  updated: number
  showPrice: boolean
  reminderDays: number
  duplicateName?: boolean
  probes?: ProbeSummary[]
  sparks?: ReadonlyMap<string, SparkEntry>
  showSparkline?: boolean
}>()

const name = computed(() => displayName(props.node))
const state = computed(() => onlineState(props.node, props.discoveryOnline))
const loc = computed(() => locationOf(props.node))
const cpu = computed(() => cpuOf(props.node))
const mem = computed(() => usageOf(props.node, 'memory'))
const disk = computed(() => usageOf(props.node, 'disk'))
const loads = computed(() => loadList(props.node, 3))
const io = computed(() => diskIo(props.node))
const speed = computed(() => netRate(props.node))
const traffic = computed(() => cycleUsage(props.node))
const recent = computed(() => recentUsage(props.node))

const nowMs = computed(() => props.updated > 0 ? props.updated : Date.now())
const upMs = computed(() => state.value.online ? uptimeMs(props.node, props.updated) : null)
const runtime = computed(() => upMs.value !== null ? runtimeProgress(upMs.value / 1000) : null)
const pay = computed(() => props.node.service_plan?.payment ?? null)
const expiry = computed(() => paymentStatus(props.node, nowMs.value))

const subtitle = computed(() => [
  osName(props.node.host?.platform?.os),
  props.node.host?.platform?.virtualization,
  props.node.metadata?.provider,
].filter(Boolean).join(' · ') || '—')

const lastReportDiff = computed(() =>
  Number.isFinite(props.node.client_timestamp) && props.node.client_timestamp > 0
    ? nowMs.value - props.node.client_timestamp
    : null)

const trafficTitle = computed(() => {
  const t = traffic.value
  const base = `${t.label}：↓${bytes(t.rx)} ↑${bytes(t.tx)}`
  if (t.limit !== null) return `${base} · 计费口径：${modeLabel(t.mode, true)}`
  if (t.planUnmatched && t.planLimit !== null) {
    return `${base} · 套餐额度 ${bytes(t.planLimit)}/${trafficPeriodLabel(t.planPeriod)}（${modeLabel(t.mode)}），因快照无对应周期起点，不套用额度进度条`
  }
  return base
})

const hasDiskIo = computed(() => io.value.read !== null || io.value.write !== null)
const hasRecent = computed(() => recent.value.rx !== null || recent.value.tx !== null)
</script>

<template>
  <RouterLink
    :to="{ name: 'node', params: { id: node.id } }"
    class="card box"
    :class="{ off: !state.online }"
  >
    <header>
      <PixelOsLogo :os="node.host?.platform?.os ?? ''" :online="state.online" />
      <h3 :title="name === node.id ? node.id : `${name} (ID: ${node.id})`">{{ name }}</h3>
      <span
        class="status display"
        :class="{ connected: state.online, single: state.stack === 'v4' || state.stack === 'v6' }"
        :title="state.label"
      >{{ state.badge }}</span>
      <PixelFlag
        v-if="loc"
        :region="loc.text"
        :title="loc.sourceLabel"
        :inferred="!loc.configured"
      />
    </header>

    <p class="sub muted" :title="subtitle">{{ subtitle }}</p>
    <NodeTags :node="node" class="tags" />

    <template v-if="state.online">
      <div class="meter">
        <span class="k display">CPU</span>
        <PixelBar :value="cpu.total" />
        <span class="v num">{{ pct(cpu.total) }}</span>
      </div>
      <div class="meter">
        <span class="k display">RAM</span>
        <PixelBar :value="mem.percent" />
        <span class="v num">{{ pair(mem.used, mem.total) }}</span>
      </div>
      <div class="meter">
        <span class="k display">DSK</span>
        <PixelBar :value="disk.percent" />
        <span class="v num">{{ pair(disk.used, disk.total) }}</span>
      </div>
    </template>
    <div v-else class="offline display">
      <PixelIcon name="alert" :size="26" />
      <span>OFFLINE</span>
      <small
        class="muted"
        :title="node.client_timestamp ? `节点时钟上报时间：${formatDateTime(node.client_timestamp, true)}（可能与服务端存在偏差）` : undefined"
      >最后上报：{{ ago(lastReportDiff) }}</small>
    </div>

    <!-- Primary traffic: quota bar ONLY when billing snapshot matches plan period -->
    <div v-if="traffic.limit !== null" class="meter traffic" :title="trafficTitle">
      <span class="k display">NET</span>
      <PixelBar
        :value="traffic.percent"
        :cells="10"
        :color="traffic.percent !== null && traffic.percent >= 90 ? 'var(--red)' : 'var(--purple)'"
      />
      <span class="v num">{{ pair(traffic.used, traffic.limit) }}</span>
    </div>
    <div v-else class="meta-line muted num" :title="trafficTitle">
      <span>{{ traffic.label }} ↓{{ bytes(traffic.rx) }} ↑{{ bytes(traffic.tx) }}</span>
      <span v-if="traffic.planUnmatched && traffic.planLimit !== null" class="plan-note">
        {{ trafficPeriodLabel(traffic.planPeriod) }}{{ bytes(traffic.planLimit) }}
      </span>
    </div>

    <div v-if="traffic.limit !== null || hasRecent || (state.online && loads.length)" class="aux muted num">
      <span v-if="state.online && loads.length" class="loads">
        负载
        <template v-for="(l, i) in loads" :key="l.periodMs">
          <span v-if="i > 0">·</span>
          <span :title="`${formatWindow(l.periodMs, true)}平均负载`">{{ formatLoad(l.value) }}</span>
        </template>
      </span>
      <span v-else-if="traffic.limit !== null">{{ traffic.label }}·{{ modeLabel(traffic.mode) }}</span>
      <span v-if="hasRecent" class="recent" title="最近 2 小时流量（traffic.recent）">
        2H ↓{{ bytes(recent.rx) }} ↑{{ bytes(recent.tx) }}
      </span>
    </div>

    <template v-if="state.online">
      <div class="net num">
        <span title="实时接收速率"><PixelIcon name="down" :size="12" class="rx" />{{ rate(speed.rx) }}</span>
        <span title="实时发送速率"><PixelIcon name="up" :size="12" class="tx" />{{ rate(speed.tx) }}</span>
      </div>
      <div v-if="hasDiskIo" class="io muted num" title="磁盘实时读写速率">
        <span>磁盘 R {{ rate(io.read) }}</span>
        <span>W {{ rate(io.write) }}</span>
      </div>

      <PingRows
        v-if="probes?.length"
        :node-id="node.id"
        :probes="probes"
        :sparks="sparks"
        :show-sparkline="showSparkline"
        class="pings"
      />
    </template>

    <section
      v-if="runtime && state.online"
      class="runtime"
      title="等级按本次系统启动（boot_time）后的完整运行天数计算，每 24 小时升一级；重启后重新累计。"
      aria-label="本次系统运行经验"
    >
      <div class="experience">
        <span>运行经验</span>
        <PixelBar :value="runtime.progress" :cells="12" color="var(--purple)" />
        <span class="level badge display num">LV.{{ runtime.label }}</span>
      </div>
      <div class="runtime-meta num">
        <span>运行 {{ uptime(upMs) }}</span>
        <span>下一级 {{ runtime.nextDays }}天</span>
      </div>
    </section>

    <footer class="muted" :class="{ 'push-bottom': !(runtime && state.online) }">
      <span v-if="duplicateName" class="id-hint num" :title="`节点 ID：${node.id}`">#{{ node.id }}</span>
      <span v-else-if="traffic.limit !== null && state.online && loads.length" class="mode-hint">{{ traffic.label }}·{{ modeLabel(traffic.mode) }}</span>
      <span class="grow" />
      <span
        v-if="showPrice && pay"
        class="num"
        :title="pay.auto_renew ? '已开启自动续费' : '手动续费'"
      >{{ money(pay.price, pay.currency) }} · {{ paymentPeriodLabel(pay.cycle.period) }}</span>
      <span
        v-if="expiry"
        class="badge num"
        :class="{ warn: !expiry.expired && expiry.days <= Math.max(0, reminderDays), dead: expiry.expired }"
        :title="`到期时刻：${formatDateTime(expiry.atMs, true)}（${formatUtcExact(expiry.atMs)}）· ${expiry.recurring ? (expiry.autoRenew ? '自动续费' : '手动续费') : '一次性'}`"
      >{{ expiry.shortLabel }}</span>
    </footer>
  </RouterLink>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  padding: 12px 14px;
  color: inherit;
  text-decoration: none;
  transition: transform 80ms steps(2), box-shadow 80ms steps(2);
}

.card:hover {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 var(--shadow);
}

.card.off {
  background: repeating-linear-gradient(135deg, var(--panel) 0 6px, var(--bg) 6px 8px);
}

header {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

h3 {
  flex: 1;
  margin: 0;
  overflow: hidden;
  font-size: var(--fs);
  font-weight: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status {
  flex: none;
  padding: 0 4px;
  background: #bd332e;
  color: #fff;
  font-size: 10px;
  line-height: 16px;
}

.status.connected {
  background: var(--green);
  color: #101b13;
}

.status.connected.single {
  background: var(--blue);
  color: #fff;
}

:root.dark .status.connected.single {
  color: #0e1621;
}

.sub {
  margin: -4px 0 1px 38px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tags {
  margin: -1px 0 2px 38px;
}

.meter {
  display: grid;
  grid-template-columns: 30px 1fr auto;
  align-items: center;
  gap: 8px;
}

.k { font-size: 12px; }

.v {
  min-width: 80px;
  text-align: right;
  white-space: nowrap;
}

.meta-line,
.aux,
.io {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 2px 8px;
  font-size: 12px;
}

.plan-note {
  border-bottom: 1px dashed var(--muted);
}

.loads {
  display: inline-flex;
  gap: 3px;
}

.recent {
  margin-left: auto;
}

.net {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding-top: 5px;
  border-top: 2px dashed var(--track);
}

.net span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.io {
  margin-top: -3px;
}

.pings {
  padding-top: 5px;
  border-top: 2px dashed var(--track);
}

.rx { color: var(--green); }
.tx { color: var(--blue); }

.offline {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 92px;
  color: var(--red);
  font-size: 16px;
}

.offline small {
  font-family: var(--font);
  font-size: 12px;
}

.runtime {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  margin-top: auto;
  border-top: 2px dashed var(--track);
}

.experience {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}

.level { color: var(--purple); }

.runtime-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 8px;
}

footer {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  flex-wrap: wrap;
  min-height: 18px;
}

footer.push-bottom {
  margin-top: auto;
  padding-top: 6px;
}

.id-hint {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-bottom: 1px dashed var(--muted);
}

.mode-hint {
  font-size: 11px;
}

.grow { flex: 1; }

.badge.warn {
  border-color: var(--ink);
  background: var(--yellow);
  color: #1b1b1f;
}

.badge.dead {
  border-color: var(--ink);
  background: var(--red);
  color: #fff;
}
</style>

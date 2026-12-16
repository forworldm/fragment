<script setup lang="ts">
import { computed } from 'vue'
import type { BarSegment } from '@/chart/types'
import NodeTags from '@/components/common/NodeTags.vue'
import PixelBar from '@/components/pixel/PixelBar.vue'
import PixelFlag from '@/components/pixel/PixelFlag.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import PixelOsLogo from '@/components/pixel/PixelOsLogo.vue'
import { displayName, locationOf, onlineState, referenceNow, uptimeMs } from '@/domain/node'
import { cpuOf, diskIo, hasSwap, loadList, netRate, tasksOf, usageOf } from '@/domain/resources'
import { runtimeProgress } from '@/domain/runtime'
import { cycleUsage } from '@/domain/traffic'
import {
  cycleKindLabel,
  locationSourceLabel,
  modeLabel,
  onlineBadge,
  onlineLabel,
  trafficPeriodLabel,
} from '@/presentation/labels'
import { buildCpuParts, buildNodeFacts } from '@/presentation/nodeDetail'
import { quotaBarColor } from '@/presentation/tones'
import type { BlingNode } from '@/types/api'
import { bytes, formatLoad, formatWindow, pair, pct, rate } from '@/utils/format'

const props = defineProps<{
  node: BlingNode
  discoveryOnline?: boolean
  updated: number
  showPrice: boolean
}>()

const nowMs = computed(() => referenceNow(props.updated))
const state = computed(() => onlineState(props.node, props.discoveryOnline))
const loc = computed(() => locationOf(props.node))
const cpu = computed(() => cpuOf(props.node))
const mem = computed(() => usageOf(props.node, 'memory'))
const swap = computed(() => usageOf(props.node, 'swap'))
const disk = computed(() => usageOf(props.node, 'disk'))
const loads = computed(() => loadList(props.node))
const tasks = computed(() => tasksOf(props.node))
const speed = computed(() => netRate(props.node))
const io = computed(() => diskIo(props.node))
const traffic = computed(() => cycleUsage(props.node))
const trafficLabel = computed(() => cycleKindLabel(traffic.value.kind))
const upMs = computed(() => state.value.online ? uptimeMs(props.node, props.updated) : null)
const runtime = computed(() => upMs.value !== null ? runtimeProgress(upMs.value / 1000) : null)
const showSwap = computed(() => hasSwap(swap.value))
const cpuParts = computed(() => buildCpuParts(cpu.value))
const cpuSegments = computed<BarSegment[]>(() => cpuParts.value.map(p => ({ value: p.value, color: p.color })))
const facts = computed(() => buildNodeFacts(props.node, {
  online: state.value.online,
  uptimeMs: upMs.value,
  nowMs: nowMs.value,
  showPrice: props.showPrice,
}))
</script>

<template>
  <section class="head box">
    <div class="title">
      <PixelOsLogo :os="node.host?.platform?.os ?? ''" :online="state.online" />
      <i class="dot" :class="{ on: state.online }" :title="onlineLabel(state)" />
      <h1>{{ displayName(node) }}</h1>
      <span
        class="status display"
        :class="{ connected: state.online, single: state.stack === 'v4' || state.stack === 'v6' }"
        :title="onlineLabel(state)"
      >{{ onlineBadge(state) }}</span>
      <PixelFlag v-if="loc" :region="loc.text" :title="locationSourceLabel(loc)" :inferred="!loc.configured" />
      <span v-if="node.metadata?.provider" class="badge">{{ node.metadata.provider }}</span>
      <span v-if="runtime" class="badge display level num" title="本次启动运行等级（每 24 小时升一级）">LV.{{ runtime.label }}</span>
    </div>

    <NodeTags :node="node" class="remark" />

    <div class="live">
      <div class="meter">
        <span class="display">CPU</span>
        <PixelBar :value="cpu.total" :cells="20" :segments="cpuSegments" />
        <span class="num">{{ pct(cpu.total) }}</span>
      </div>
      <div v-if="cpuParts.length" class="cpu-legend muted num">
        <span v-for="p in cpuParts" :key="p.key">
          <i :style="{ background: p.color }" />{{ p.label }} {{ p.value.toFixed(1) }}%
        </span>
      </div>

      <div class="meter">
        <span class="display">RAM</span>
        <PixelBar :value="mem.percent" :cells="20" />
        <span class="num">{{ pair(mem.used, mem.total) }}</span>
      </div>

      <div v-if="showSwap" class="meter">
        <span class="display">SWP</span>
        <PixelBar :value="swap.percent" :cells="20" />
        <span class="num">{{ pair(swap.used, swap.total) }}</span>
      </div>

      <div class="meter">
        <span class="display">DSK</span>
        <PixelBar :value="disk.percent" :cells="20" />
        <span class="num">{{ pair(disk.used, disk.total) }}</span>
      </div>

      <div
        v-if="traffic.limit !== null"
        class="meter"
        :title="`${trafficLabel} ↓${bytes(traffic.rx)} ↑${bytes(traffic.tx)} · ${modeLabel(traffic.mode, true)}`"
      >
        <span class="display">NET</span>
        <PixelBar
          :value="traffic.percent"
          :cells="20"
          :color="quotaBarColor(traffic.percent)"
        />
        <span class="num">{{ pair(traffic.used, traffic.limit) }}</span>
      </div>
      <div v-else class="meter net">
        <span class="display">NET</span>
        <span class="num muted">
          {{ trafficLabel }} ↓{{ bytes(traffic.rx) }} ↑{{ bytes(traffic.tx) }}
          <template v-if="traffic.planUnmatched && traffic.planLimit !== null">
            （套餐 {{ bytes(traffic.planLimit) }}/{{ trafficPeriodLabel(traffic.planPeriod) }}，无对应周期快照）
          </template>
        </span>
      </div>

      <div class="meter net">
        <span class="display">SPD</span>
        <span class="num">
          <PixelIcon name="down" :size="12" class="rx" />{{ rate(speed.rx) }}
          <PixelIcon name="up" :size="12" class="tx" />{{ rate(speed.tx) }}
        </span>
      </div>

      <div class="meter net">
        <span class="display">I/O</span>
        <span class="num muted">
          读 {{ rate(io.read) }} <span class="sep">·</span> 写 {{ rate(io.write) }}
        </span>
      </div>

      <div class="mini-stats num">
        <div v-for="l in loads" :key="l.periodMs" class="mini-stat">
          <span class="muted">负载 {{ formatWindow(l.periodMs) }}</span>
          <b>{{ formatLoad(l.value) }}</b>
        </div>
        <div class="mini-stat">
          <span class="muted">进程</span>
          <b>{{ tasks.processes ?? '—' }}</b>
        </div>
        <div class="mini-stat">
          <span class="muted">线程</span>
          <b>{{ tasks.threads ?? '—' }}</b>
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
</template>

<style scoped>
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

.rx { color: var(--green); }
.tx { color: var(--blue); margin-left: 10px; }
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
</style>

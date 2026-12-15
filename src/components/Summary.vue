<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { speedHistory } from '@/api/stream'
import type { BlingNode } from '@/api/types'
import { onlineState } from '@/domain/node'
import { netRate } from '@/domain/resources'
import { aggregateRxTx, calendarMonthUsage, recentUsage, totalUsage } from '@/domain/traffic'
import { axisTop, bytes, formatDateTime, rate } from '@/lib/format'
import ExpiryReminder from './ExpiryReminder.vue'
import PixelChart from './PixelChart.vue'
import PixelGuardian from './PixelGuardian.vue'
import PixelIcon from './PixelIcon.vue'
import PixelWelcome from './PixelWelcome.vue'

const props = defineProps<{
  nodes: BlingNode[]
  discovery: ReadonlyMap<string, boolean>
  updated: number
  scopeKey: string
  scopeLabel: string
}>()

const states = computed(() => props.nodes.map(node => ({
  node,
  state: onlineState(node, props.discovery.get(node.id)),
})))

const onlineCount = computed(() => states.value.filter(x => x.state.online).length)
const stackSummary = computed(() => {
  let dual = 0
  let v4 = 0
  let v6 = 0
  for (const { state } of states.value) {
    if (state.stack === 'dual') dual++
    else if (state.stack === 'v4') v4++
    else if (state.stack === 'v6') v6++
  }
  return [
    dual ? `双栈 ${dual}` : '',
    v4 ? `仅v4 ${v4}` : '',
    v6 ? `仅v6 ${v6}` : '',
  ].filter(Boolean).join(' · ')
})

const heartGrid = ref<HTMLElement>()
const heartColumns = ref(8)
let heartObserver: ResizeObserver | undefined
onMounted(() => {
  heartObserver = new ResizeObserver(([entry]) => {
    if (entry) heartColumns.value = Math.max(1, Math.floor((entry.contentRect.width + 4) / 24))
  })
  if (heartGrid.value) heartObserver.observe(heartGrid.value)
})
onBeforeUnmount(() => heartObserver?.disconnect())

const heartLayout = computed(() => {
  const capacity = heartColumns.value * 3
  if (props.nodes.length <= capacity) return { count: props.nodes.length, overflowColumns: 0 }
  let columns = 1
  while (columns < heartColumns.value) {
    const remaining = props.nodes.length - (capacity - columns)
    if (String(remaining).length * 9 + 9 <= columns * 24 - 4) break
    columns++
  }
  return { count: capacity - columns, overflowColumns: columns }
})

const hearts = computed(() => [...states.value]
  .sort((a, b) => Number(b.state.online) - Number(a.state.online))
  .slice(0, heartLayout.value.count))

const speed = computed(() => {
  const onlineRates = states.value.filter(x => x.state.online).map(x => netRate(x.node))
  return aggregateRxTx(onlineRates)
})

const month = computed(() => aggregateRxTx(props.nodes.map(calendarMonthUsage)))
const recent = computed(() => aggregateRxTx(props.nodes.map(recentUsage)))
const total = computed(() => aggregateRxTx(props.nodes.map(totalUsage)))

const monthPartial = computed(() =>
  month.value.totalNodes > 0 && (month.value.rxKnown < month.value.totalNodes || month.value.txKnown < month.value.totalNodes))

const history = computed(() => speedHistory.value.get(props.scopeKey) ?? [])
const times = computed(() => history.value.map((_, i) => i))
const series = computed(() => [
  { name: '接收', color: '--green', values: history.value.map(p => p.rx) },
  { name: '发送', color: '--blue', values: history.value.map(p => p.tx) },
])
const top = computed(() => axisTop(Math.max(0, ...history.value.map(p => Math.max(p.rx, p.tx))), 1024 * 64, 1024))
const nowMs = computed(() => props.updated > 0 ? props.updated : Date.now())
</script>

<template>
  <section class="overview box" aria-labelledby="overview-title">
    <header class="overview-heading">
      <PixelGuardian :size="36" aria-hidden="true" />
      <h2 id="overview-title">概览</h2>
      <span class="scope muted">
        {{ scopeLabel }}
        <template v-if="updated > 0"> · 更新于 <span class="num">{{ formatDateTime(updated, true).slice(11) }}</span></template>
      </span>
    </header>

    <div class="summary">
      <div class="tile">
        <span class="label muted">在线节点</span>
        <div class="party">
          <span class="big display num">{{ onlineCount }}<small>/{{ nodes.length }}</small></span>
          <div ref="heartGrid" class="hearts" aria-hidden="true" title="一颗爱心表示一台节点的在线状态">
            <PixelIcon
              v-for="item in hearts"
              :key="item.node.id"
              :name="item.state.online ? 'heart' : 'heart-empty'"
              :size="20"
              :class="{ connected: item.state.online }"
            />
            <span
              v-if="nodes.length > hearts.length"
              class="muted num heart-overflow"
              :style="{ gridColumn: `span ${heartLayout.overflowColumns}` }"
            >+{{ nodes.length - hearts.length }}</span>
          </div>
        </div>
        <span class="muted">
          {{ !nodes.length ? '等待节点加入' : nodes.length - onlineCount ? `${nodes.length - onlineCount} 台离线` : '全部在线' }}
          <template v-if="stackSummary"> · {{ stackSummary }}</template>
        </span>
      </div>

      <div class="tile">
        <span class="label muted">实时速率（在线节点合计）</span>
        <span class="speed num">
          <span><PixelIcon name="down" :size="12" class="rx" />{{ rate(onlineCount ? speed.rx : 0) }}</span>
          <span><PixelIcon name="up" :size="12" class="tx" />{{ rate(onlineCount ? speed.tx : 0) }}</span>
        </span>
        <PixelChart
          v-if="history.length > 1"
          class="spark"
          :times="times"
          :series="series"
          :top="top"
          :format="v => rate(v)"
          :axes="false"
          :height="36"
          :px="2"
        />
        <div v-else class="spark wait" title="等待下一次快照推送以绘制实时速率迷你图" />
      </div>

      <div class="tile">
        <span
          class="label muted"
          :title="monthPartial ? `部分节点缺少自然月快照读数（接收 ${month.rxKnown}/${month.totalNodes}，发送 ${month.txKnown}/${month.totalNodes}），仅汇总已知项` : '由 traffic.total 减去 snapshots.calendar.month 计算'"
        >
          自然月流量<template v-if="monthPartial"> *</template>
        </span>
        <span class="speed num">
          <span><PixelIcon name="down" :size="12" class="rx" />{{ bytes(month.rx) }}</span>
          <span><PixelIcon name="up" :size="12" class="tx" />{{ bytes(month.tx) }}</span>
        </span>
        <span class="muted num sub-traffic">
          近2H ↓{{ bytes(recent.rx) }} ↑{{ bytes(recent.tx) }} · 累计 ↓{{ bytes(total.rx) }} ↑{{ bytes(total.tx) }}
        </span>
      </div>
    </div>

    <ExpiryReminder :nodes="nodes" :scope-key="scopeKey" :now-ms="nowMs" />
    <PixelWelcome :nodes="nodes" :discovery="discovery" :updated="updated" />
  </section>
</template>

<style scoped>
.overview { min-width: 0; }

.overview-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 20px;
  border-bottom: 2px solid var(--track);
}

.overview-heading h2 {
  margin: 0;
  font-size: 20px;
  font-weight: normal;
}

.scope {
  margin-left: auto;
  overflow-wrap: anywhere;
  text-align: right;
}

.summary {
  display: grid;
  gap: 0;
  grid-template-columns: 1fr;
}

@media (min-width: 780px) {
  .summary {
    grid-template-columns: fit-content(34%) minmax(0, 1fr) fit-content(34%);
  }
}

.tile {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  min-width: 0;
  padding: 14px 20px;
}

.tile + .tile {
  border-left: 2px solid var(--track);
}

.big {
  font-size: 24px;
  line-height: 1.2;
  margin: 0;
}

.big small {
  font-size: 16px;
  color: var(--muted);
}

.party {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.hearts {
  display: grid;
  grid-template-columns: repeat(auto-fill, 20px);
  grid-auto-rows: 20px;
  align-items: center;
  gap: 4px;
  color: var(--muted);
  width: 188px;
  max-width: 100%;
}

.heart-overflow { white-space: nowrap; font-size: 14px; }

.connected {
  color: var(--green);
  filter: drop-shadow(1px 1px 0 var(--ink));
}

.speed {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: 24px;
  line-height: 1.2;
}

.speed span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.sub-traffic {
  overflow-wrap: anywhere;
}

.rx { color: var(--green); }
.tx { color: var(--blue); }

.spark { margin-top: 4px; }
.wait {
  height: 36px;
  border-bottom: 2px dashed var(--track);
}

@media (max-width: 779px) {
  .summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .overview-heading { padding: 12px; }
  .tile:first-child {
    grid-column: 1 / -1;
    border-bottom: 2px solid var(--track);
  }
  .tile:nth-child(2) { border-left: 0; }
  .tile { padding: 14px 12px; }
  .big,
  .speed { font-size: 20px; gap: 4px 8px; }
}

@media (max-width: 480px) {
  .summary { grid-template-columns: minmax(0, 1fr); }
  .tile + .tile {
    border-left: 0;
    border-top: 2px solid var(--track);
  }
  .tile:first-child { border-bottom: 0; }
}
</style>

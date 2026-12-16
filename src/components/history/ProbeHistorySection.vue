<script setup lang="ts">
import { computed } from 'vue'
import PixelChart from '@/components/chart/PixelChart.vue'
import {
  buildMergedProbes,
  fmtMs,
  fmtMsAxis,
  fmtPct,
  fmtPctAxis,
  type HistoryAxis,
  type ProbeHistoryResult,
} from '@/presentation/historyCharts'
import type { ProbeRequestState } from '@/types/history'
import { formatLoss, formatMs } from '@/utils/format'
import HistoryStatusDot from './HistoryStatusDot.vue'
import ProbeSplitList from './ProbeSplitList.vue'

const props = defineProps<{
  hours: number
  sharedAxis?: HistoryAxis | null
  totalTargets: number
  previewLimit: number
  activeTargets: readonly string[]
  results: ReadonlyMap<string, ProbeHistoryResult>
  requests: ReadonlyMap<string, ProbeRequestState>
  hidden: ReadonlySet<string>
}>()

const emit = defineEmits<{
  toggle: [target: string]
  solo: [target: string]
  showAll: []
}>()

const syncTime = defineModel<number | null>('syncTime', { required: true })
const view = defineModel<'merged' | 'split'>('view', { required: true })
const showBand = defineModel<boolean>('showBand', { required: true })
const expanded = defineModel<boolean>('expanded', { required: true })

const merged = computed(() =>
  buildMergedProbes(props.activeTargets, props.results, props.hidden, showBand.value, props.hours, props.requests, props.sharedAxis))
</script>

<template>
  <section v-if="!totalTargets" class="box panel">
    <h2 class="display">PING</h2>
    <p class="state-msg muted">该节点没有探测目标。</p>
  </section>

  <template v-else>
    <section class="box panel">
      <div class="panel-head">
        <div class="ping-title">
          <h2 class="display">PING</h2>
          <button
            v-if="view === 'merged' && hidden.size"
            class="btn sm display"
            type="button"
            @click="emit('showAll')"
          >ALL</button>
        </div>
        <div class="btn-row">
          <button
            v-if="view === 'merged'"
            class="btn sm"
            type="button"
            :aria-pressed="showBand"
            @click="showBand = !showBand"
          >最小-最大范围带</button>
          <button class="btn sm" type="button" :aria-pressed="view === 'merged'" @click="view = 'merged'">合并对比</button>
          <button class="btn sm" type="button" :aria-pressed="view === 'split'" @click="view = 'split'">逐线路</button>
        </div>
      </div>

      <p v-if="merged.allError && !merged.allSkeleton" class="state-msg err">{{ merged.allError }}</p>

      <template v-if="view === 'merged'">
        <ul class="legend">
          <li v-for="e in merged.entries" :key="e.target">
            <button
              type="button"
              class="probe-btn"
              :class="{ off: hidden.has(e.target), disabled: e.skeleton || e.status !== 'ok' }"
              :disabled="e.skeleton || e.status !== 'ok'"
              :aria-pressed="!e.skeleton && e.status === 'ok' && !hidden.has(e.target)"
              title="单击显示/隐藏 · 双击只看此线路"
              @click="emit('toggle', e.target)"
              @dblclick.prevent="emit('solo', e.target)"
            >
              <i class="swatch" :style="{ background: `var(${e.color})` }" />
              <span>{{ e.target }}</span>
              <HistoryStatusDot :status="e.legendStatus" />
              <span v-if="!e.skeleton && e.status === 'not_found'" class="muted badge-note" title="新目标尚未写入历史库（HTTP 404）">尚无历史</span>
              <span v-else-if="!e.skeleton && e.status === 'error' && !merged.allError" class="err">{{ e.error }}</span>
              <span v-else-if="!e.skeleton && e.status === 'ok'" class="muted num">
                {{ e.avg === null ? '—' : formatMs(e.avg, 1) }}
                <template v-if="e.avgStd !== null"> · σ{{ e.avgStd.toFixed(1) }}</template>
                · 丢包 {{ formatLoss(e.avgLoss) }}
              </span>
            </button>
          </li>
        </ul>

        <div v-if="merged.showSkeleton" class="skeleton chart-skel" />
        <PixelChart
          v-else-if="merged.hasAnyChartData"
          v-model:sync-time="syncTime"
          :times="merged.times"
          :domain-from="merged.fromMs"
          :domain-to="merged.toMs"
          :step-ms="merged.stepMs"
          :series="merged.latencySeries"
          :bands="merged.bands"
          :top="merged.top"
          :format="fmtMs"
          :y-format="fmtMsAxis"
          :x-format="merged.xFmt"
          :tick-format="merged.tickFmt"
          :ticks="merged.ticks"
          :fill="false"
          :height="210"
          aria-label="多线路探测延迟历史"
        />
        <p v-else-if="!merged.allError" class="state-msg muted">所选时间范围内暂无探测延迟采样。</p>
      </template>

      <ProbeSplitList v-else v-model:sync-time="syncTime" :merged="merged" />

      <div v-if="totalTargets > previewLimit" class="more-row">
        <button class="btn sm" type="button" @click="expanded = !expanded">
          {{ expanded ? '收起多余探测目标' : `加载其余 ${totalTargets - previewLimit} 个探测目标` }}
        </button>
      </div>
    </section>

    <section v-if="view === 'merged' && !merged.allError && merged.hasAnyOk && !merged.showSkeleton" class="box panel">
      <div class="panel-head">
        <h2><span class="display">LOSS</span> · 丢包率</h2>
        <span class="muted">与 PING 共用线路筛选 · 纵轴固定 0–100% · 全丢包桶延迟为空缺</span>
      </div>
      <PixelChart
        v-if="merged.hasAnyChartData"
        v-model:sync-time="syncTime"
        :times="merged.times"
        :domain-from="merged.fromMs"
        :domain-to="merged.toMs"
        :step-ms="merged.stepMs"
        :series="merged.lossSeries"
        :top="100"
        :format="fmtPct"
        :y-format="fmtPctAxis"
        :x-format="merged.xFmt"
        :tick-format="merged.tickFmt"
        :ticks="merged.ticks"
        :fill="false"
        :height="150"
        aria-label="多线路丢包率历史"
      />
      <p v-else class="state-msg muted">暂无丢包率历史数据。</p>
    </section>
  </template>
</template>

<style scoped>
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

.more-row {
  display: flex;
  justify-content: center;
  margin-top: 12px;
}
</style>

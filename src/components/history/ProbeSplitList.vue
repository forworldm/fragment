<script setup lang="ts">
import PixelChart from '@/components/chart/PixelChart.vue'
import {
  fmtMs,
  fmtMsAxis,
  fmtPct,
  fmtPctAxis,
  singleProbeTop,
  type MergedProbesView,
} from '@/presentation/historyCharts'
import { formatLoss, formatMs } from '@/utils/format'
import HistoryStatusDot from './HistoryStatusDot.vue'

defineProps<{
  merged: MergedProbesView
}>()

const syncTime = defineModel<number | null>('syncTime', { required: true })
</script>

<template>
  <div class="split-probes">
    <article v-for="e in merged.entries" :key="e.target" class="split-card">
      <header class="panel-head">
        <h3><i class="swatch" :style="{ background: `var(${e.color})` }" />{{ e.target }}<HistoryStatusDot :status="e.indicator" /></h3>
        <span v-if="!e.skeleton && e.status === 'ok'" class="muted num">
          均值 {{ e.avg === null ? '—' : formatMs(e.avg, 1) }} · σ {{ e.avgStd === null ? '—' : `${e.avgStd.toFixed(1)}ms` }} · 丢包 {{ formatLoss(e.avgLoss) }}
        </span>
      </header>
      <div v-if="e.skeleton" class="skeleton chart-skel-sm" />
      <p v-else-if="e.status === 'not_found'" class="state-msg muted">新探测目标尚未写入历史库（HTTP 404）。</p>
      <template v-else-if="e.status === 'error'">
        <p v-if="!merged.allError" class="state-msg err">{{ e.error }}</p>
      </template>
      <p v-else-if="!e.hasChartData" class="state-msg muted">该时段暂无采样。</p>
      <template v-else>
        <PixelChart
          v-model:sync-time="syncTime"
          :times="merged.times" :domain-from="merged.fromMs" :domain-to="merged.toMs" :step-ms="merged.stepMs"
          :series="[{ name: '平均延迟', color: e.color, values: e.values, notes: e.notes }]"
          :bands="[{ min: e.min, max: e.max, color: e.color }]"
          :top="singleProbeTop(e)" :format="fmtMs" :y-format="fmtMsAxis"
          :x-format="merged.xFmt" :tick-format="merged.tickFmt" :ticks="merged.ticks"
          :fill="false" :height="140"
        />
        <PixelChart
          v-model:sync-time="syncTime"
          class="loss-sub"
          :times="merged.times" :domain-from="merged.fromMs" :domain-to="merged.toMs" :step-ms="merged.stepMs"
          :series="[{ name: '丢包率', color: '--red', values: e.lossValues }]"
          :top="100" :format="fmtPct" :y-format="fmtPctAxis"
          :x-format="merged.xFmt" :tick-format="merged.tickFmt" :ticks="merged.ticks"
          :fill="true" :height="76"
        />
      </template>
    </article>
  </div>
</template>

<style scoped>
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
</style>

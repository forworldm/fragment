<script setup lang="ts">
import { computed } from 'vue'
import PixelChart from '@/components/chart/PixelChart.vue'
import { DAILY_TRAFFIC_RANGES, TRAFFIC_RANGES } from '@/config/history'
import type { TrafficChartMode } from '@/config/historyPreferences'
import {
  buildDailyTrafficChart,
  buildTrafficChart,
  fmtMiB,
  fmtMiBAxis,
} from '@/presentation/historyCharts'
import type { HistoryStatus } from '@/presentation/historyStatus'
import type { DailyTrafficData, HistoryEnvelope, TrafficHistoryData } from '@/types/api'
import { utcDayLabel, utcDayTick } from '@/utils/datetime'
import { formatMiB, formatTzOffset } from '@/utils/format'
import HistoryStatusDot from './HistoryStatusDot.vue'

const props = defineProps<{
  trafficData: HistoryEnvelope<TrafficHistoryData> | null
  trafficSkeleton: boolean
  trafficStatus: HistoryStatus
  trafficError: string
  dailyData: HistoryEnvelope<DailyTrafficData> | null
  dailySkeleton: boolean
  dailyStatus: HistoryStatus
  dailyError: string
  timezoneOffsetMs: number | null | undefined
}>()

const trafficHours = defineModel<number>('trafficHours', { required: true })
const dailyHours = defineModel<number>('dailyHours', { required: true })
const trafficMode = defineModel<TrafficChartMode>('trafficMode', { required: true })
const dailyMode = defineModel<TrafficChartMode>('dailyMode', { required: true })

const trafficChart = computed(() => buildTrafficChart(props.trafficData, trafficMode.value, trafficHours.value))
const dailyChart = computed(() => buildDailyTrafficChart(props.dailyData, dailyMode.value, props.timezoneOffsetMs ?? 0))
</script>

<template>
  <div class="charts">
    <section class="box panel">
      <div class="panel-head">
        <div class="panel-title">
          <h2><span class="display">TRAFFIC</span> · 流量趋势（3 分钟）</h2>
          <HistoryStatusDot :status="trafficStatus" />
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
      <div v-if="!trafficSkeleton && trafficChart && trafficChart.aligned.observedCount > 0" class="chart-summary num muted">
        <span><i class="swatch" style="background: var(--green)" />接收 {{ formatMiB(trafficChart.sumRx) }}</span>
        <span><i class="swatch" style="background: var(--blue)" />发送 {{ formatMiB(trafficChart.sumTx) }}</span>
        <span>合计 {{ formatMiB(trafficChart.sumRx + trafficChart.sumTx) }}</span>
        <span>有效桶 {{ trafficChart.aligned.observedCount }}/{{ trafficChart.aligned.times.length }}</span>
      </div>
      <div v-if="trafficSkeleton" class="skeleton chart-skel" />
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
        <div class="panel-title">
          <h2><span class="display">DAILY</span> · 每日流量</h2>
          <HistoryStatusDot :status="dailyStatus" />
        </div>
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
      <div v-if="!dailySkeleton && dailyChart && dailyChart.aligned.observedCount > 0" class="chart-summary num muted">
        <span><i class="swatch" style="background: var(--green)" />接收 {{ formatMiB(dailyChart.sumRx) }}</span>
        <span><i class="swatch" style="background: var(--blue)" />发送 {{ formatMiB(dailyChart.sumTx) }}</span>
        <span>合计 {{ formatMiB(dailyChart.sumRx + dailyChart.sumTx) }}</span>
        <span>有记录 {{ dailyChart.aligned.observedCount }}/{{ dailyChart.aligned.times.length }} 天</span>
      </div>
      <div v-if="dailySkeleton" class="skeleton chart-skel" />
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
      <p class="panel-note muted">按节点保存的日历日汇总（时区 {{ formatTzOffset(timezoneOffsetMs) }}），可含当日已有记录。</p>
    </section>
  </div>
</template>

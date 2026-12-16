<script setup lang="ts">
import { computed } from 'vue'
import PixelChart from '@/components/chart/PixelChart.vue'
import {
  buildConnectionChart,
  buildLoadChart,
  buildResourceCharts,
  fmtCount,
  fmtLoad,
  fmtPct,
  fmtPctAxis,
  fmtRate,
  fmtRateAxis,
  type HistoryAxis,
  type LoadHistoryItem,
} from '@/presentation/historyCharts'
import type { HistoryStatus } from '@/presentation/historyStatus'
import type { HistoryEnvelope, ResourceHistoryData } from '@/types/api'
import HistoryStatusDot from './HistoryStatusDot.vue'

const props = defineProps<{
  hours: number
  sharedAxis?: HistoryAxis | null
  resData: HistoryEnvelope<ResourceHistoryData> | null
  resSkeleton: boolean
  resStatus: HistoryStatus
  resError: string
  hasLoadWindows: boolean
  loadData: readonly LoadHistoryItem[] | null
  loadSkeleton: boolean
  loadStatus: HistoryStatus
  loadError: string
}>()

const syncTime = defineModel<number | null>('syncTime', { required: true })
const connSplit = defineModel<boolean>('connSplit', { required: true })

const charts = computed(() => buildResourceCharts(props.resData, props.hours, props.sharedAxis))
const connChart = computed(() => buildConnectionChart(charts.value.aligned?.points ?? [], connSplit.value))
const loadChart = computed(() => buildLoadChart(props.loadData ?? [], props.hours, props.sharedAxis))
const hasRes = computed(() => charts.value.hasChartData)
</script>

<template>
  <div v-if="resSkeleton" class="charts">
    <div v-for="i in 4" :key="i" class="box skeleton chart-skel" />
  </div>
  <section v-else-if="resError" class="box panel">
    <div class="panel-title">
      <h2 class="display">RESOURCES</h2>
      <HistoryStatusDot :status="resStatus" />
    </div>
    <p class="state-msg err">{{ resError }}</p>
  </section>
  <div v-else class="charts">
    <template v-if="hasRes && charts.aligned">
      <section class="box panel">
        <div class="panel-head">
          <div class="panel-title"><h2 class="display">CPU</h2><HistoryStatusDot :status="resStatus" /></div>
          <span class="muted">加权平均 %</span>
        </div>
        <PixelChart
          v-model:sync-time="syncTime"
          :times="charts.aligned.times" :domain-from="charts.aligned.fromMs" :domain-to="charts.aligned.toMs" :step-ms="charts.aligned.stepMs"
          :series="charts.cpu.series" :top="charts.cpu.top" :format="fmtPct" :y-format="fmtPctAxis"
          :x-format="charts.xFmt" :tick-format="charts.tickFmt" :ticks="charts.ticks" aria-label="CPU 使用率历史"
        />
      </section>

      <section class="box panel">
        <div class="panel-head">
          <div class="panel-title"><h2 class="display">MEMORY</h2><HistoryStatusDot :status="resStatus" /></div>
          <span class="muted">使用率 %</span>
        </div>
        <PixelChart
          v-model:sync-time="syncTime"
          :times="charts.aligned.times" :domain-from="charts.aligned.fromMs" :domain-to="charts.aligned.toMs" :step-ms="charts.aligned.stepMs"
          :series="charts.mem.series" :top="charts.mem.top" :format="fmtPct" :y-format="fmtPctAxis"
          :x-format="charts.xFmt" :tick-format="charts.tickFmt" :ticks="charts.ticks" aria-label="内存使用率历史"
        />
      </section>

      <section class="box panel">
        <div class="panel-head">
          <div class="panel-title"><h2 class="display">DISK</h2><HistoryStatusDot :status="resStatus" /></div>
          <span class="muted">使用率 %</span>
        </div>
        <PixelChart
          v-model:sync-time="syncTime"
          :times="charts.aligned.times" :domain-from="charts.aligned.fromMs" :domain-to="charts.aligned.toMs" :step-ms="charts.aligned.stepMs"
          :series="charts.disk.series" :top="charts.disk.top" :format="fmtPct" :y-format="fmtPctAxis"
          :x-format="charts.xFmt" :tick-format="charts.tickFmt" :ticks="charts.ticks" aria-label="磁盘使用率历史"
        />
      </section>
    </template>
    <section v-else class="box panel wide">
      <div class="panel-title">
        <h2 class="display">RESOURCES</h2>
        <HistoryStatusDot :status="resStatus" />
      </div>
      <p class="state-msg muted">该时间范围内暂无已结束的资源历史采样。</p>
    </section>

    <!-- Load average history (dynamic window_ms from snapshot) -->
    <section class="box panel" :class="{ wide: !hasRes }">
      <div class="panel-head">
        <div class="panel-title"><h2 class="display">LOAD</h2><HistoryStatusDot :status="loadStatus" /></div>
        <div v-if="!loadSkeleton && loadChart" class="inline-legend muted">
          <span v-for="s in loadChart.series" :key="s.name"><i class="swatch" :style="{ background: `var(${s.color})` }" />{{ s.name }}</span>
        </div>
      </div>
      <p v-if="!hasLoadWindows" class="state-msg muted">该节点快照未上报负载窗口（status.resources.load 为空）。</p>
      <div v-else-if="loadSkeleton" class="skeleton chart-skel" />
      <p v-else-if="loadError" class="state-msg err">{{ loadError }}</p>
      <PixelChart
        v-else-if="loadChart && loadChart.hasChartData"
        v-model:sync-time="syncTime"
        :times="loadChart.times" :domain-from="loadChart.fromMs" :domain-to="loadChart.toMs" :step-ms="loadChart.stepMs"
        :series="loadChart.series" :top="loadChart.top" :format="fmtLoad"
        :x-format="charts.xFmt" :tick-format="loadChart.tickFmt" :ticks="loadChart.ticks" :fill="false" aria-label="系统平均负载历史"
      />
      <p v-else class="state-msg muted">该时间范围内暂无匹配的负载历史记录。</p>
    </section>

    <template v-if="hasRes && charts.aligned">
      <section class="box panel wide">
        <div class="panel-head">
          <div class="panel-title"><h2 class="display">NETWORK</h2><HistoryStatusDot :status="resStatus" /></div>
          <div class="inline-legend muted">
            <span><i class="swatch" style="background: var(--green)" />接收 RX</span>
            <span><i class="swatch" style="background: var(--blue)" />发送 TX</span>
          </div>
        </div>
        <PixelChart
          v-model:sync-time="syncTime"
          :times="charts.aligned.times" :domain-from="charts.aligned.fromMs" :domain-to="charts.aligned.toMs" :step-ms="charts.aligned.stepMs"
          :series="charts.net.series" :top="charts.net.top" :format="fmtRate" :y-format="fmtRateAxis"
          :x-format="charts.xFmt" :tick-format="charts.tickFmt" :ticks="charts.ticks" :fill="false" :height="170" aria-label="网络速率历史"
        />
      </section>

      <section class="box panel">
        <div class="panel-head">
          <div class="panel-title"><h2 class="display">CONNECTIONS</h2><HistoryStatusDot :status="resStatus" /></div>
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
          :times="charts.aligned.times" :domain-from="charts.aligned.fromMs" :domain-to="charts.aligned.toMs" :step-ms="charts.aligned.stepMs"
          :series="connChart.series" :top="connChart.top" :format="fmtCount"
          :x-format="charts.xFmt" :tick-format="charts.tickFmt" :ticks="charts.ticks" :fill="false" aria-label="连接数历史"
        />
      </section>

      <section class="box panel">
        <div class="panel-head">
          <div class="panel-title"><h2 class="display">TASKS</h2><HistoryStatusDot :status="resStatus" /></div>
          <div class="inline-legend muted">
            <span><i class="swatch" style="background: var(--yellow)" />进程</span>
            <span><i class="swatch" style="background: var(--purple)" />线程</span>
          </div>
        </div>
        <PixelChart
          v-model:sync-time="syncTime"
          :times="charts.aligned.times" :domain-from="charts.aligned.fromMs" :domain-to="charts.aligned.toMs" :step-ms="charts.aligned.stepMs"
          :series="charts.tasks.series" :top="charts.tasks.top" :format="fmtCount"
          :x-format="charts.xFmt" :tick-format="charts.tickFmt" :ticks="charts.ticks" :fill="false" aria-label="进程与线程数历史"
        />
      </section>
    </template>
  </div>
</template>

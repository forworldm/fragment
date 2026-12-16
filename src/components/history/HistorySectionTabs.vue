<script setup lang="ts">
import type { HistorySectionTab } from '@/presentation/historyCharts'

const model = defineModel<HistorySectionTab>({ required: true })

const TABS: readonly { id: HistorySectionTab, label: string }[] = [
  { id: 'all', label: '全部历史' },
  { id: 'traffic', label: '流量趋势' },
  { id: 'resources', label: '资源与负载' },
  { id: 'probes', label: '网络探测' },
  { id: 'availability', label: '在线可用率' },
]
</script>

<template>
  <div class="section-tabs" role="group" aria-label="历史图表分类">
    <button
      v-for="tab in TABS"
      :key="tab.id"
      class="btn"
      type="button"
      :aria-pressed="model === tab.id"
      @click="model = tab.id"
    >{{ tab.label }}</button>
  </div>
</template>

<style scoped>
.section-tabs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
</style>

<script setup lang="ts">
import PixelAvailability from '@/components/chart/PixelAvailability.vue'
import { AVAILABILITY_RANGES } from '@/config/history'
import type { HistoryStatus } from '@/presentation/historyStatus'
import type { AvailabilityData, HistoryEnvelope } from '@/types/api'
import HistoryStatusDot from './HistoryStatusDot.vue'

defineProps<{
  data: HistoryEnvelope<AvailabilityData> | null
  skeleton: boolean
  status: HistoryStatus
  error: string
}>()

const days = defineModel<number>('days', { required: true })
</script>

<template>
  <section class="box panel">
    <div class="panel-head">
      <div class="panel-title">
        <h2><span class="display">AVAILABILITY</span> · 在线可用率</h2>
        <HistoryStatusDot :status="status" />
      </div>
      <div class="btn-row">
        <button
          v-for="r in AVAILABILITY_RANGES"
          :key="r.days"
          class="btn sm display"
          type="button"
          :aria-pressed="days === r.days"
          @click="days = r.days"
        >{{ r.label }}</button>
      </div>
    </div>
    <div v-if="skeleton" class="skeleton chart-skel-sm" />
    <p v-else-if="error" class="state-msg err">{{ error }}</p>
    <PixelAvailability v-else-if="data?.data.points.length" :points="data.data.points" />
    <p v-else class="state-msg muted">所选范围内暂无已结束的 UTC 自然日可用率记录。</p>
  </section>
</template>

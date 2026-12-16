<script setup lang="ts">
import { computed } from 'vue'
import { historyStatusLabel, type HistoryStatus } from '@/presentation/historyStatus'

const props = defineProps<{ status: HistoryStatus }>()
const label = computed(() => historyStatusLabel(props.status))
</script>

<template>
  <span v-if="status" class="status-square" role="img" :data-status="status" :aria-label="label">
    <i class="dot" :class="status" aria-hidden="true" />
  </span>
</template>

<style scoped>
.status-square {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 12px;
  height: 12px;
  vertical-align: middle;
}

.dot.loading {
  background: var(--blue);
  animation: history-status-blink 1.2s steps(2, end) infinite;
}

.dot.warning {
  background: var(--yellow);
}

@keyframes history-status-blink {
  50% { opacity: 0.25; }
}
</style>

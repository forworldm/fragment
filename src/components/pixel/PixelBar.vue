<script setup lang="ts">
import { computed } from 'vue'
import { computeBarCells } from '@/chart/bar'
import type { BarSegment } from '@/chart/types'

const props = withDefaults(defineProps<{
  /** Percentage 0..100, or null when the metric is unknown. */
  value: number | null
  cells?: number
  color?: string
  /** Optional stacked percentage segments (e.g. CPU user/system/iowait/steal). */
  segments?: BarSegment[]
}>(), { cells: 10 })

const unknown = computed(() => props.value === null || !Number.isFinite(props.value))
const clamped = computed(() => unknown.value ? 0 : Math.max(0, Math.min(100, props.value!)))
const cellColors = computed(() => computeBarCells(props.value, props.cells, props.color, props.segments))
</script>

<template>
  <div
    class="bar"
    :class="{ unknown }"
    role="meter"
    :aria-valuenow="unknown ? undefined : Math.round(clamped)"
    :aria-valuetext="unknown ? '未知' : undefined"
    aria-valuemin="0"
    aria-valuemax="100"
    :style="{ '--n': cells }"
  >
    <i v-for="(c, idx) in cellColors" :key="idx" :style="c ? { background: c } : undefined" />
  </div>
</template>

<style scoped>
.bar {
  display: grid;
  grid-template-columns: repeat(var(--n), 1fr);
  gap: 2px;
  height: 12px;
  padding: 2px;
  border: 2px solid var(--ink);
  background: var(--panel);
}

.bar.unknown {
  border-style: dashed;
  border-color: var(--muted);
}

i {
  background: var(--track);
}

.bar.unknown i {
  opacity: 0.45;
}
</style>

<script setup lang="ts">
import { computed } from 'vue'

export interface BarSegment {
  value: number
  color: string
}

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

const tone = computed(() => props.color
  ?? (clamped.value >= 90 ? 'var(--red)' : clamped.value >= 70 ? 'var(--yellow)' : 'var(--green)'))

/** Color for each 1-based cell, or undefined when unlit. */
const cellColors = computed<(string | undefined)[]>(() => {
  const n = props.cells
  if (unknown.value) return Array.from({ length: n }, () => undefined)
  const totalLit = Math.min(n, Math.ceil((clamped.value / 100) * n))
  const segs = props.segments?.filter(s => Number.isFinite(s.value) && s.value > 0)
  if (!segs?.length || totalLit === 0) {
    return Array.from({ length: n }, (_, i) => i < totalLit ? tone.value : undefined)
  }

  const segSum = segs.reduce((a, b) => a + b.value, 0)
  const out: (string | undefined)[] = Array.from({ length: n }, () => undefined)
  if (segSum <= 0) return out

  // Largest-remainder allocation across `totalLit` pixel blocks so stacked colors stay proportional.
  const raw = segs.map(s => (s.value / segSum) * totalLit)
  const counts = raw.map(r => Math.floor(r))
  let rem = totalLit - counts.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, frac: r - counts[i]! })).sort((a, b) => b.frac - a.frac)
  for (let k = 0; k < rem; k++) {
    const pick = order[k % order.length]
    if (pick) counts[pick.i] = (counts[pick.i] ?? 0) + 1
  }
  let cursor = 0
  segs.forEach((s, idx) => {
    const c = counts[idx] ?? 0
    for (let j = 0; j < c && cursor < n; j++) out[cursor++] = s.color
  })
  return out
})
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

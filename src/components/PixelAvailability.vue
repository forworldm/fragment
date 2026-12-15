<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AvailabilityPoint } from '@/api/types'

const props = defineProps<{
  points: AvailabilityPoint[]
}>()

const active = ref<AvailabilityPoint | null>(null)

const stats = computed(() => {
  const known = props.points
    .map(p => p.online_percent)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const nullDays = props.points.length - known.length
  const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null
  return { total: props.points.length, known: known.length, nullDays, avg }
})

function tone(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'none'
  if (v >= 99.9) return 'full'
  if (v >= 99) return 'good'
  if (v >= 95) return 'warn'
  return 'bad'
}

function labelOf(p: AvailabilityPoint): string {
  if (p.online_percent === null) {
    return `${p.day} (UTC)：空值（无服务端观测或全天在线时长为 0）`
  }
  return `${p.day} (UTC)：在线 ${p.online_percent.toFixed(1)}%`
}
</script>

<template>
  <div class="avail">
    <div class="meta-row">
      <span class="num">
        <template v-if="stats.avg !== null">
          有效日均值 <b class="avg">{{ stats.avg.toFixed(2) }}%</b>
          <span class="muted">（{{ stats.known }}/{{ stats.total }} 天有非空值）</span>
        </template>
        <span v-else class="muted">所选范围内暂无非空可用率记录</span>
      </span>
      <span class="inspect num" :class="{ muted: !active }">
        {{ active ? labelOf(active) : '悬停或聚焦方块查看单日 UTC 可用率' }}
      </span>
    </div>

    <div
      class="blocks"
      role="list"
      aria-label="每日在线可用率（UTC 已结束自然日）"
      :style="{ '--cols': Math.max(1, points.length) }"
      @pointerleave="active = null"
    >
      <button
        v-for="p in points"
        :key="p.day"
        type="button"
        role="listitem"
        class="day"
        :class="[tone(p.online_percent), { selected: active?.day === p.day }]"
        :title="labelOf(p)"
        :aria-label="labelOf(p)"
        @pointerenter="active = p"
        @focus="active = p"
        @blur="active = null"
      />
    </div>

    <div v-if="points.length" class="axis muted num">
      <span>{{ points[0]!.day }}</span>
      <ul class="key" aria-hidden="true">
        <li><i class="full" />≥99.9%</li>
        <li><i class="good" />≥99%</li>
        <li><i class="warn" />≥95%</li>
        <li><i class="bad" />&lt;95%</li>
        <li><i class="none" />空值</li>
      </ul>
      <span>{{ points.at(-1)!.day }}</span>
    </div>

    <p class="footnote muted">
      仅统计已结束的 UTC 自然日。斜纹空值（null）表示当天无服务端有效观测或节点在线时长为 0，Bling 接口不区分这两种情况，因此不计入上方均值。
    </p>
  </div>
</template>

<style scoped>
.avail {
  display: grid;
  gap: 8px;
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 6px 16px;
}

.avg {
  color: var(--green);
  font-weight: normal;
  font-size: 16px;
}

.inspect {
  font-size: 12px;
}

.blocks {
  display: grid;
  grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  gap: 2px;
  padding: 3px;
  border: 2px solid var(--ink);
  background: var(--bg);
}

.day {
  display: block;
  height: 24px;
  min-width: 0;
  padding: 0;
  border: 0;
  cursor: pointer;
  transition: transform 80ms steps(2);
}

.day.selected,
.day:hover {
  outline: 2px solid var(--ink);
  outline-offset: -1px;
  transform: translateY(-2px);
  z-index: 1;
}

.full { background: var(--green); }
.good { background: color-mix(in srgb, var(--green) 68%, var(--yellow)); }
.warn { background: var(--yellow); }
.bad { background: var(--red); }
.none {
  background: repeating-linear-gradient(135deg, var(--track) 0 3px, var(--panel) 3px 6px);
}

.axis {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  font-size: 12px;
}

.key {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.key li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.key i {
  display: inline-block;
  width: 10px;
  height: 10px;
  border: 1px solid var(--ink);
}

.footnote {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
}

@media (max-width: 639px) {
  .blocks {
    gap: 1px;
  }
  .day {
    height: 20px;
  }
}
</style>

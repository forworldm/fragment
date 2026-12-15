<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { sparkKey, type SparkEntry } from '@/api/pingSpark'
import { latencyColor, type ProbeSummary } from '@/domain/probes'
import type { SparkSample } from '@/domain/series'
import { formatDateTime, formatLoss, formatMs } from '@/lib/format'

const props = defineProps<{
  nodeId: string
  probes: ProbeSummary[]
  sparks?: ReadonlyMap<string, SparkEntry>
  showSparkline?: boolean
}>()

const hovered = shallowRef<{ target: string, index: number, x: number, y: number } | null>(null)
const tip = ref<HTMLDivElement>()
const position = ref({ left: 0, top: 0 })

function sparkOf(target: string): SparkEntry | undefined {
  if (!props.showSparkline || !props.sparks) return undefined
  return props.sparks.get(sparkKey(props.nodeId, target))
}

const activeSample = computed<{ target: string, sample: SparkSample } | null>(() => {
  const h = hovered.value
  if (!h) return null
  const entry = sparkOf(h.target)
  if (!entry || entry.state !== 'ok') return null
  const sample = entry.samples[h.index]
  return sample ? { target: h.target, sample } : null
})

async function showSample(event: PointerEvent, target: string, index: number) {
  if (event.pointerType === 'touch') return
  const h = { target, index, x: event.clientX, y: event.clientY }
  hovered.value = h
  await nextTick()
  if (hovered.value !== h || !tip.value) return
  const { width, height } = tip.value.getBoundingClientRect()
  position.value = {
    left: Math.max(8, Math.min(h.x + 12, window.innerWidth - width - 8)),
    top: h.y >= height + 20 ? h.y - height - 12 : h.y + 12,
  }
}

const hideTip = () => { hovered.value = null }
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hideTip() }
onMounted(() => {
  window.addEventListener('scroll', hideTip, true)
  window.addEventListener('resize', hideTip)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', hideTip, true)
  window.removeEventListener('resize', hideTip)
  window.removeEventListener('keydown', onKey)
})

/** Bar height in 2px steps (6 levels), capped at 300 ms so one slow route doesn't flatten peers. */
function barHeight(s: SparkSample): number {
  if (s.kind === 'loss') return 100
  if (s.kind === 'gap') return 17
  return Math.max(17, Math.min(100, Math.ceil((s.latencyMs / 300) * 6) * (100 / 6)))
}

function barColor(s: SparkSample): string {
  if (s.kind === 'loss') return 'var(--red)'
  if (s.kind === 'gap') return 'var(--track)'
  return latencyColor(s.latencyMs)
}

function rowTitle(p: ProbeSummary): string {
  const parts = [p.target]
  if (p.count === 0) {
    parts.push('尚无采样（ping_count = 0）')
  }
  else {
    parts.push(`平均 ${p.avg === null ? '全丢包' : formatMs(p.avg, 1)}`)
    if (p.min !== null && p.max !== null) parts.push(`范围 ${formatMs(p.min, 1)}–${formatMs(p.max, 1)}`)
    if (p.stddev !== null) parts.push(`σ ${formatMs(p.stddev, 1)}`)
    parts.push(`丢包 ${formatLoss(p.loss)} (${p.lost}/${p.count})`)
  }
  if (p.timestamp) parts.push(`采样 ${formatDateTime(p.timestamp, true)}`)
  return parts.join(' · ')
}

function rangePct(v: number | null): number {
  if (v === null) return 0
  return Math.max(0, Math.min(100, (v / 300) * 100))
}

function sampleText(s: SparkSample): string {
  if (s.kind === 'gap') return '无采样'
  if (s.kind === 'loss') return '100% 丢包'
  const loss = s.lossPct !== null && s.lossPct > 0 ? ` · 丢包 ${formatLoss(s.lossPct)}` : ''
  return `${formatMs(s.latencyMs, 1)}${loss}`
}

function sampleTime(ms: number): string {
  return formatDateTime(ms).slice(11, 16)
}
</script>

<template>
  <div class="ping">
    <div v-for="p in probes" :key="p.target" class="row" :title="rowTitle(p)">
      <span class="name">{{ p.target }}</span>

      <span
        v-if="sparkOf(p.target)?.state === 'ok'"
        class="strip"
        :class="{ inspecting: hovered?.target === p.target }"
        title=""
        aria-hidden="true"
        @pointerleave="hideTip"
      >
        <span
          v-for="(s, i) in (sparkOf(p.target) as { state: 'ok', samples: SparkSample[] }).samples"
          :key="s.atMs"
          class="sample"
          :class="{ active: hovered?.target === p.target && hovered.index === i, gap: s.kind === 'gap' }"
          @pointerenter="showSample($event, p.target, i)"
          @pointermove="showSample($event, p.target, i)"
        >
          <i :style="{ height: `${barHeight(s)}%`, background: barColor(s) }" />
        </span>
      </span>

      <!-- Fallback when history sparkline is off, 503, or target is newly added (404): realtime min-avg-max pixel bar -->
      <span v-else-if="p.avg !== null" class="range-bar" aria-hidden="true">
        <i
          v-if="p.min !== null && p.max !== null"
          class="range-span"
          :style="{
            left: `${rangePct(p.min)}%`,
            width: `${Math.max(4, rangePct(p.max) - rangePct(p.min))}%`,
            background: latencyColor(p.avg),
          }"
        />
        <i
          class="range-dot"
          :style="{ left: `${Math.min(94, rangePct(p.avg))}%`, background: latencyColor(p.avg) }"
        />
      </span>
      <span v-else class="range-empty muted" aria-hidden="true">
        {{ p.count === 0 ? '待采样' : sparkOf(p.target)?.state === 'not_found' ? '新目标' : '无回包' }}
      </span>

      <span
        class="ms num"
        :style="{ color: latencyColor(p.avg, p.count > 0 && p.ok === 0) }"
      >{{ p.avg !== null ? formatMs(p.avg) : p.count > 0 ? '超时' : '—' }}</span>
      <span class="loss num" :class="p.tone">{{ formatLoss(p.loss) }}</span>
    </div>
  </div>

  <Teleport to="body">
    <div
      v-if="activeSample"
      ref="tip"
      class="ping-tip box"
      role="tooltip"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
    >
      <span class="tip-name">{{ activeSample.target }}</span>
      <span class="muted num">{{ sampleTime(activeSample.sample.atMs) }}</span>
      <span
        class="num"
        :style="{ color: activeSample.sample.kind === 'gap' ? 'var(--muted)' : barColor(activeSample.sample) }"
      >{{ sampleText(activeSample.sample) }}</span>
    </div>
  </Teleport>
</template>

<style scoped>
.ping {
  display: grid;
  gap: 4px;
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 74px) minmax(0, 1fr) 44px 36px;
  align-items: center;
  gap: 6px;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.strip {
  display: flex;
  align-items: flex-end;
  gap: 1px;
  height: 12px;
  overflow: hidden;
}

.sample {
  position: relative;
  display: flex;
  align-items: flex-end;
  flex: 1 1 0;
  min-width: 0;
  height: 100%;
  transition: opacity 80ms steps(2, end);
}

.sample i {
  width: 100%;
}

.sample.gap i {
  opacity: 0.7;
}

.strip.inspecting .sample:not(.active) {
  opacity: 0.45;
}

.sample.active {
  background: var(--track);
}

.sample.active::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 1px solid var(--ink);
  pointer-events: none;
}

.range-bar {
  position: relative;
  height: 8px;
  background: var(--track);
  border-top: 2px solid var(--panel);
  border-bottom: 2px solid var(--panel);
}

.range-span {
  position: absolute;
  top: 0;
  bottom: 0;
  opacity: 0.45;
}

.range-dot {
  position: absolute;
  top: -2px;
  width: 4px;
  height: 8px;
}

.range-empty {
  font-size: 11px;
  text-align: center;
  border-bottom: 2px dashed var(--track);
  line-height: 12px;
}

.ms,
.loss {
  text-align: right;
  white-space: nowrap;
}

.loss {
  color: var(--muted);
}

.loss.warn {
  color: var(--yellow);
}

.loss.danger {
  color: var(--red);
}

.ping-tip {
  position: fixed;
  z-index: 50;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 3px 3px 0 var(--shadow);
}

.tip-name {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>

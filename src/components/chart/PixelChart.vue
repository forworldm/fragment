<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { drawPixelChart } from '@/chart/renderer'
import {
  buildXLabels,
  buildYLabels,
  computeMaxGap,
  hoverPercent,
  nearestTimeIndex,
  resolveChartDomain,
  widestYLabel,
} from '@/chart/scale'
import type { ChartBand, ChartMode, Series } from '@/chart/types'
import { observeResize, observeRootClass } from '@/platform/observers'

const props = withDefaults(defineProps<{
  /** Bucket start timestamps (epoch ms), ascending, one per value. */
  times: number[]
  series: Series[]
  /** Optional min-max dithered range bands (e.g. probe min/max latency). */
  bands?: ChartBand[]
  top: number
  /** Value formatter for tooltip (and Y-axis when `yFormat` is omitted). */
  format: (v: number) => string
  /** Optional compact formatter for Y-axis labels. */
  yFormat?: (v: number) => string
  /** Tooltip time formatter. */
  xFormat?: (ms: number) => string
  /** Axis tick label formatter. */
  tickFormat?: (ms: number) => string
  ticks?: number[]
  /** Explicit server-aligned axis bounds (`meta.from_ms` / `meta.to_ms`). */
  domainFrom?: number
  domainTo?: number
  /** Expected bucket interval in ms; gaps wider than `1.5 * stepMs` break the line. */
  stepMs?: number
  /** Rendering style: stepped 8-bit line or grouped/stacked pixel bars. */
  mode?: ChartMode
  /** In `bar` mode, stack series vertically instead of placing side-by-side. */
  stacked?: boolean
  height?: number
  /** Chart pixel size in CSS pixels. */
  px?: number
  axes?: boolean
  /** Dithered checkerboard fill beneath the first non-dim series in `step` mode. */
  fill?: boolean
  /** Optional shared timestamp for linked crosshair across sibling charts. */
  syncTime?: number | null
  /** Accessible label when keyboard-focused. */
  ariaLabel?: string
}>(), {
  mode: 'step',
  stacked: false,
  height: 160,
  px: 2,
  axes: true,
  fill: true,
  syncTime: null,
})

const emit = defineEmits<{
  'update:syncTime': [ms: number | null]
}>()

const plot = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
const size = shallowRef({ w: 0, h: 0 })
// Store the inspected time so a refreshed bucket array does not move the cursor to another sample.
const localHover = ref<number | null>(null)

const domain = computed(() => resolveChartDomain(props.times, props.domainFrom, props.domainTo, props.stepMs))
const maxGap = computed(() => computeMaxGap(props.times, props.stepMs))

function draw() {
  if (!canvas.value) return
  drawPixelChart(canvas.value, size.value.w, size.value.h, {
    times: props.times,
    series: props.series,
    bands: props.bands,
    from: domain.value.from,
    to: domain.value.to,
    maxGap: maxGap.value,
    top: props.top,
    stepMs: props.stepMs,
    mode: props.mode,
    stacked: props.stacked,
    px: props.px,
    axes: props.axes,
    fill: props.fill,
  })
}

let stopResize: (() => void) | undefined
let stopTheme: (() => void) | undefined
onMounted(() => {
  if (plot.value) {
    stopResize = observeResize(plot.value, (w, h) => {
      size.value = { w: Math.floor(w), h: Math.floor(h) }
    })
  }
  // Redraw when `:root` class changes (e.g. `.dark` toggle) so CSS tokens stay fresh without importing a store.
  stopTheme = observeRootClass(() => requestAnimationFrame(draw))
})
onBeforeUnmount(() => {
  stopResize?.()
  stopTheme?.()
})

watch(
  [size, () => props.series, () => props.bands, () => props.times, () => props.top, () => props.mode, () => props.stacked, domain],
  draw,
  { flush: 'post' },
)

const activeIndex = computed<number | null>(() => {
  if (!props.times.length) return null
  const { from, to } = domain.value
  if (localHover.value !== null && localHover.value >= from && localHover.value <= to) {
    return nearestTimeIndex(props.times, localHover.value)
  }
  if (props.syncTime !== null && props.syncTime !== undefined && props.syncTime >= from && props.syncTime <= to) {
    return nearestTimeIndex(props.times, props.syncTime)
  }
  return null
})

function onMove(e: PointerEvent) {
  if (!props.times.length || !plot.value) return
  const r = plot.value.getBoundingClientRect()
  if (r.width <= 0) return
  const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
  const { from, to } = domain.value
  const idx = nearestTimeIndex(props.times, from + f * (to - from))
  localHover.value = props.times[idx] ?? null
  emit('update:syncTime', props.times[idx] ?? null)
}

function onLeave() {
  localHover.value = null
  emit('update:syncTime', null)
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.times.length) return
  if (e.key === 'Escape') { onLeave(); return }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  const step = e.shiftKey ? 5 : 1
  const cur = activeIndex.value ?? (e.key === 'ArrowLeft' ? props.times.length - 1 : 0)
  const next = Math.max(0, Math.min(props.times.length - 1, cur + (e.key === 'ArrowLeft' ? -step : step)))
  localHover.value = props.times[next] ?? null
  emit('update:syncTime', props.times[next] ?? null)
}

const hoverX = computed(() => {
  const idx = activeIndex.value
  return idx === null ? 0 : hoverPercent(props.times[idx]!, domain.value.from, domain.value.to)
})

const yLabels = computed(() => buildYLabels(props.top, props.yFormat ?? props.format))
const widestY = computed(() => widestYLabel(yLabels.value))
const xLabels = computed(() => buildXLabels(props.ticks, domain.value.from, domain.value.to, props.tickFormat ?? props.xFormat))
const isDirectHover = computed(() => localHover.value !== null && localHover.value >= domain.value.from && localHover.value <= domain.value.to)
</script>

<template>
  <div class="chart" :class="{ axes }">
    <div v-if="axes" class="y" aria-hidden="true">
      <span class="y-spacer">{{ widestY }}</span>
      <span v-for="l in yLabels" :key="l.f" class="y-tick num" :style="{ top: `${(1 - l.f) * 100}%` }">{{ l.text }}</span>
    </div>
    <div
      ref="plot"
      class="plot"
      :style="{ height: `${height}px` }"
      :tabindex="axes && times.length ? 0 : undefined"
      :aria-label="ariaLabel"
      @pointermove="onMove"
      @pointerleave="onLeave"
      @keydown="onKeyDown"
      @blur="onLeave"
    >
      <canvas ref="canvas" />
      <template v-if="activeIndex !== null && axes">
        <i class="cursor" :class="{ linked: !isDirectHover }" :style="{ left: `${hoverX}%` }" />
        <div v-if="isDirectHover" class="tip box" :class="{ flip: hoverX > 58 }" :style="{ left: `${hoverX}%` }">
          <div v-if="xFormat" class="muted num">{{ xFormat(times[activeIndex]!) }}</div>
          <div v-for="s in series" :key="s.name" class="row">
            <i :style="{ background: s.color.startsWith('--') ? `var(${s.color})` : s.color, opacity: s.dim ? 0.42 : 1 }" />
            <span class="sname">{{ s.name }}</span>
            <b class="num">{{ s.values[activeIndex] == null ? '无数据' : format(s.values[activeIndex]!) }}</b>
            <small v-if="s.notes?.[activeIndex]" class="muted num note">{{ s.notes[activeIndex] }}</small>
          </div>
        </div>
      </template>
    </div>
    <div v-if="axes" class="x" aria-hidden="true">
      <span
        v-for="l in xLabels"
        :key="l.left"
        class="num"
        :class="{ 'edge-l': l.left < 8, 'edge-r': l.left > 92 }"
        :style="{ left: `${l.left}%` }"
      >{{ l.text }}</span>
    </div>
  </div>
</template>

<style scoped>
.chart {
  position: relative;
  display: grid;
  grid-template-columns: 1fr;
}

.chart.axes {
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 6px;
}

.y {
  position: relative;
  min-width: 38px;
  color: var(--muted);
  font-size: 12px;
  text-align: right;
}

.y-spacer {
  display: block;
  visibility: hidden;
  white-space: nowrap;
  padding-left: 2px;
}

.y-tick {
  position: absolute;
  right: 0;
  transform: translateY(-50%);
  white-space: nowrap;
  line-height: 1;
}

.plot {
  position: relative;
  border-left: 2px solid var(--ink);
  border-bottom: 2px solid var(--ink);
  touch-action: pan-y;
  cursor: crosshair;
}

.chart:not(.axes) .plot {
  border: 0;
  cursor: default;
}

canvas {
  position: absolute;
  inset: 0;
  display: block;
}

.x {
  grid-column: 2;
  position: relative;
  height: 18px;
  color: var(--muted);
  font-size: 12px;
  overflow: hidden;
}

.x span {
  position: absolute;
  top: 4px;
  transform: translateX(-50%);
  white-space: nowrap;
}

.x span.edge-l {
  transform: translateX(0);
}

.x span.edge-r {
  transform: translateX(-100%);
}

.cursor {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: repeating-linear-gradient(var(--ink) 0 4px, transparent 4px 8px);
  pointer-events: none;
}

.cursor.linked {
  opacity: 0.45;
}

.tip {
  position: absolute;
  top: 4px;
  z-index: 5;
  margin-left: 10px;
  padding: 5px 8px;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 3px 3px 0 var(--shadow);
  max-width: min(340px, 82vw);
}

.tip.flip {
  transform: translateX(-100%);
  margin-left: -10px;
}

.row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.row i {
  width: 8px;
  height: 8px;
  flex: none;
}

.sname {
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 140px;
}

.row b {
  margin-left: auto;
  padding-left: 10px;
  font-weight: normal;
}

.note {
  padding-left: 4px;
  font-size: 11px;
}
</style>

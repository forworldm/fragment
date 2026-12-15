<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { dark } from '@/lib/theme'

export interface ChartBand {
  min: (number | null)[]
  max: (number | null)[]
  color: string
  label?: string
}

export interface Series {
  name: string
  /** CSS custom property such as '--green', resolved at draw time. */
  color: string
  values: (number | null)[]
  /** Drawn faint and behind primary series. */
  dim?: boolean
  /** Optional extra per-point text shown in tooltip (e.g. min-max or σ). */
  notes?: (string | null)[]
}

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
  mode?: 'step' | 'bar'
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
const localHover = ref<number | null>(null)

const from = computed(() => props.domainFrom ?? props.times[0] ?? 0)
const to = computed(() => {
  if (props.domainTo !== undefined && props.domainTo > from.value) return props.domainTo
  const last = props.times.at(-1)
  if (last !== undefined && last > from.value) return last
  return from.value + (props.stepMs ?? 1)
})

const maxGap = computed(() => {
  if (props.stepMs && props.stepMs > 0) return props.stepMs * 1.5
  const deltas = props.times.slice(1).map((t, i) => t - props.times[i]!).sort((a, b) => a - b)
  return (deltas[deltas.length >> 1] ?? Infinity) * 2.5
})

function resolveColor(css: CSSStyleDeclaration, token: string): string {
  return token.startsWith('--') ? (css.getPropertyValue(token).trim() || '#2fa85a') : token
}

function draw() {
  const el = canvas.value
  const { w, h } = size.value
  if (!el || !w || !h) return
  const W = Math.max(1, Math.floor(w / props.px))
  const H = Math.max(1, Math.floor(h / props.px))
  el.width = W
  el.height = H
  el.style.width = `${W * props.px}px`
  el.style.height = `${H * props.px}px`
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, W, H)
  const css = getComputedStyle(el)

  // Dotted quarter gridlines.
  if (props.axes) {
    ctx.fillStyle = resolveColor(css, '--track')
    for (const f of [0.25, 0.5, 0.75]) {
      const y = Math.round((H - 1) * (1 - f))
      for (let x = 0; x < W; x += 3) ctx.fillRect(x, y, 1, 1)
    }
  }

  if (!props.times.length) return

  const span = to.value - from.value || 1
  const safeTop = props.top > 0 ? props.top : 1
  const colOf = (t: number) => Math.max(0, Math.min(W - 1, Math.round(((t - from.value) / span) * (W - 1))))
  const rowOf = (v: number) => (H - 1) - Math.round(Math.min(1, Math.max(0, v / safeTop)) * (H - 1))

  // 1. Optional min-max range bands (sparse 8-bit dither behind lines).
  if (props.bands?.length && props.mode === 'step') {
    for (const band of props.bands) {
      ctx.fillStyle = resolveColor(css, band.color)
      const step = props.stepMs ?? Math.max(1, span / Math.max(1, props.times.length))
      for (let i = 0; i < props.times.length; i++) {
        const lo = band.min[i]
        const hi = band.max[i]
        if (lo == null || hi == null || !Number.isFinite(lo) || !Number.isFinite(hi)) continue
        const t = props.times[i]!
        const x0 = colOf(t)
        const nextT = props.times[i + 1]
        const x1 = nextT !== undefined && nextT - t <= maxGap.value
          ? Math.max(x0 + 1, colOf(nextT))
          : Math.max(x0 + 1, colOf(Math.min(to.value, t + step)))
        const yTop = rowOf(Math.max(lo, hi))
        const yBot = rowOf(Math.min(lo, hi))
        ctx.globalAlpha = 0.28
        for (let cx = x0; cx < x1 && cx < W; cx++) {
          for (let cy = yTop; cy <= yBot; cy++) {
            if ((cx + cy) % 2 === 0) ctx.fillRect(cx, cy, 1, 1)
          }
        }
        // Subtle pixel cap on min and max boundaries.
        ctx.globalAlpha = 0.42
        ctx.fillRect(x0, yTop, Math.max(1, x1 - x0), 1)
        ctx.fillRect(x0, yBot, Math.max(1, x1 - x0), 1)
      }
    }
    ctx.globalAlpha = 1
  }

  // 2. Pixel bar mode (ideal for 3-min & daily traffic histograms).
  if (props.mode === 'bar') {
    const visible = props.series.filter(s => !s.dim)
    if (!visible.length) return
    const n = props.times.length
    const slotW = Math.max(1, W / Math.max(1, n))
    const gapPx = slotW >= 5 ? 1 : 0
    const innerW = Math.max(1, Math.floor(slotW) - gapPx)

    for (let i = 0; i < n; i++) {
      const t = props.times[i]!
      const xStart = Math.min(W - 1, Math.max(0, Math.floor(((t - from.value) / span) * W)))
      if (props.stacked || innerW < visible.length) {
        let baseVal = 0
        for (const s of visible) {
          const v = s.values[i]
          if (v == null || !Number.isFinite(v) || v <= 0) continue
          const yBot = baseVal === 0 ? H : rowOf(baseVal)
          baseVal += v
          const yTop = rowOf(baseVal)
          const bh = Math.max(1, yBot - yTop)
          ctx.fillStyle = resolveColor(css, s.color)
          ctx.fillRect(xStart, Math.min(H - 1, yTop), innerW, bh)
        }
      }
      else {
        const subW = Math.max(1, Math.floor(innerW / visible.length))
        visible.forEach((s, si) => {
          const v = s.values[i]
          if (v == null || !Number.isFinite(v) || v <= 0) return
          const yTop = rowOf(v)
          const bh = Math.max(1, H - yTop)
          ctx.fillStyle = resolveColor(css, s.color)
          ctx.fillRect(xStart + si * subW, yTop, subW, bh)
        })
      }
    }
    ctx.globalAlpha = 1
    return
  }

  // 3. Stepped 8-bit line mode (faint series first, primary series on top).
  const order = props.series.map((s, index) => ({ s, index })).reverse()
  const layers = [...order.filter(o => o.s.dim), ...order.filter(o => !o.s.dim)]
  const firstPrimary = props.series.findIndex(s => !s.dim)

  layers.forEach(({ s, index }) => {
    const cols: { x: number, t: number, lastT: number, sum: number, n: number, endsWithGap: boolean, hasGap: boolean }[] = []
    props.times.forEach((t, i) => {
      const x = colOf(t)
      const v = s.values[i]
      let last = cols.at(-1)
      if (!last || last.x !== x) {
        cols.push(last = { x, t, lastT: t, sum: 0, n: 0, endsWithGap: false, hasGap: false })
      }
      last.lastT = t
      if (v === null || v === undefined || !Number.isFinite(v)) {
        last.hasGap = true
        last.endsWithGap = true
      }
      else {
        last.sum += v
        last.n++
        last.endsWithGap = false
      }
    })

    const color = resolveColor(css, s.color)
    ctx.fillStyle = color
    const lineAlpha = s.dim ? 0.42 : 1
    ctx.globalAlpha = lineAlpha
    const dither = props.fill && index === firstPrimary && !s.dim

    const drawSegment = (x: number, y: number, width: number) => {
      ctx.fillRect(x, y, width, 1)
      if (!dither) return
      ctx.globalAlpha = 0.42
      for (let cx = x; cx < x + width && cx < W; cx++) {
        for (let cy = y + 1 + ((cx + y + 1) % 2); cy < H; cy += 2) {
          ctx.fillRect(cx, cy, 1, 1)
        }
      }
      ctx.globalAlpha = lineAlpha
    }

    for (let i = 0; i < cols.length; i++) {
      const a = cols[i]!
      if (!a.n) continue
      const ya = rowOf(a.sum / a.n)
      const b = cols[i + 1]
      const continuous = Boolean(b && b.n && !a.endsWithGap && (b.t - a.lastT) <= maxGap.value)
      if (continuous && b) {
        drawSegment(a.x, ya, Math.max(1, b.x - a.x))
        const yb = rowOf(b.sum / b.n)
        ctx.fillRect(b.x, Math.min(ya, yb), 1, Math.abs(yb - ya) + 1)
      }
      else {
        // Isolated observed bucket before a gap: draw a crisp visible dot/bucket tick.
        const bucketPx = props.stepMs ? Math.max(1, Math.min(4, Math.floor((props.stepMs / span) * W))) : 1
        drawSegment(a.x, ya, bucketPx)
      }
    }
    ctx.globalAlpha = 1
  })
}

let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    const r = entry.contentRect
    size.value = { w: Math.floor(r.width), h: Math.floor(r.height) }
  })
  if (plot.value) observer.observe(plot.value)
})
onBeforeUnmount(() => observer?.disconnect())

watch(
  [size, () => props.series, () => props.bands, () => props.times, () => props.top, () => props.mode, () => props.stacked, from, to],
  draw,
  { flush: 'post' },
)
watch(dark, () => requestAnimationFrame(draw))

function nearest(ms: number): number {
  let lo = 0
  let hi = props.times.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (props.times[mid]! < ms) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && ms - props.times[lo - 1]! < props.times[lo]! - ms) lo--
  return lo
}

const activeIndex = computed<number | null>(() => {
  if (!props.times.length) return null
  if (localHover.value !== null && localHover.value < props.times.length) return localHover.value
  if (props.syncTime !== null && props.syncTime !== undefined && props.syncTime >= from.value && props.syncTime <= to.value) {
    return nearest(props.syncTime)
  }
  return null
})

function onMove(e: PointerEvent) {
  if (!props.times.length || !plot.value) return
  const r = plot.value.getBoundingClientRect()
  if (r.width <= 0) return
  const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
  const idx = nearest(from.value + f * (to.value - from.value))
  localHover.value = idx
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
  localHover.value = next
  emit('update:syncTime', props.times[next] ?? null)
}

const hoverX = computed(() => {
  const idx = activeIndex.value
  if (idx === null) return 0
  const t = props.times[idx]!
  return Math.max(0, Math.min(100, ((t - from.value) / ((to.value - from.value) || 1)) * 100))
})

const yLabels = computed(() => {
  const fmt = props.yFormat ?? props.format
  return [1, 0.75, 0.5, 0.25, 0].map(f => ({ f, text: fmt(props.top * f) }))
})
const widestY = computed(() => yLabels.value.reduce((best, l) => l.text.length > best.length ? l.text : best, '100%'))

const xLabels = computed(() => {
  const span = (to.value - from.value) || 1
  return (props.ticks ?? [])
    .map(t => ({
      left: ((t - from.value) / span) * 100,
      text: (props.tickFormat ?? props.xFormat)?.(t) ?? '',
    }))
    .filter(item => item.left >= 0 && item.left <= 100)
})

const isDirectHover = computed(() => localHover.value !== null)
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

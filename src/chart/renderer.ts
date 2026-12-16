import type { ChartBand, ChartDrawOptions, Series } from './types.ts'

export type ColorResolver = (token: string) => string

interface GridMetrics {
  W: number
  H: number
  from: number
  to: number
  span: number
  colOf: (t: number) => number
  rowOf: (v: number) => number
}

export function createCssColorResolver(css: Pick<CSSStyleDeclaration, 'getPropertyValue'>): ColorResolver {
  return (token: string) => token.startsWith('--') ? (css.getPropertyValue(token).trim() || '#2fa85a') : token
}

function drawGridlines(ctx: CanvasRenderingContext2D, W: number, H: number, colorOf: ColorResolver): void {
  ctx.fillStyle = colorOf('--track')
  for (const f of [0.25, 0.5, 0.75]) {
    const y = Math.round((H - 1) * (1 - f))
    for (let x = 0; x < W; x += 3) ctx.fillRect(x, y, 1, 1)
  }
}

function drawRangeBands(
  ctx: CanvasRenderingContext2D,
  g: GridMetrics,
  times: readonly number[],
  bands: readonly ChartBand[],
  maxGap: number,
  stepMs: number | undefined,
  colorOf: ColorResolver,
): void {
  for (const band of bands) {
    ctx.fillStyle = colorOf(band.color)
    const step = stepMs ?? Math.max(1, g.span / Math.max(1, times.length))
    for (let i = 0; i < times.length; i++) {
      const lo = band.min[i]
      const hi = band.max[i]
      if (lo == null || hi == null || !Number.isFinite(lo) || !Number.isFinite(hi)) continue
      const t = times[i]!
      const x0 = g.colOf(t)
      const nextT = times[i + 1]
      const x1 = nextT !== undefined && nextT - t <= maxGap
        ? Math.max(x0 + 1, g.colOf(nextT))
        : Math.max(x0 + 1, g.colOf(Math.min(g.to, t + step)))
      const yTop = g.rowOf(Math.max(lo, hi))
      const yBot = g.rowOf(Math.min(lo, hi))
      ctx.globalAlpha = 0.28
      for (let cx = x0; cx < x1 && cx < g.W; cx++) {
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

function drawBars(
  ctx: CanvasRenderingContext2D,
  g: GridMetrics,
  times: readonly number[],
  series: readonly Series[],
  stacked: boolean,
  colorOf: ColorResolver,
): void {
  const visible = series.filter(s => !s.dim)
  if (!visible.length) return
  const n = times.length
  const slotW = Math.max(1, g.W / Math.max(1, n))
  const gapPx = slotW >= 5 ? 1 : 0
  const innerW = Math.max(1, Math.floor(slotW) - gapPx)

  for (let i = 0; i < n; i++) {
    const t = times[i]!
    const xStart = Math.min(g.W - 1, Math.max(0, Math.floor(((t - g.from) / g.span) * g.W)))
    if (stacked || innerW < visible.length) {
      let baseVal = 0
      for (const s of visible) {
        const v = s.values[i]
        if (v == null || !Number.isFinite(v) || v <= 0) continue
        const yBot = baseVal === 0 ? g.H : g.rowOf(baseVal)
        baseVal += v
        const yTop = g.rowOf(baseVal)
        const bh = Math.max(1, yBot - yTop)
        ctx.fillStyle = colorOf(s.color)
        ctx.fillRect(xStart, Math.min(g.H - 1, yTop), innerW, bh)
      }
    }
    else {
      const subW = Math.max(1, Math.floor(innerW / visible.length))
      visible.forEach((s, si) => {
        const v = s.values[i]
        if (v == null || !Number.isFinite(v) || v <= 0) return
        const yTop = g.rowOf(v)
        const bh = Math.max(1, g.H - yTop)
        ctx.fillStyle = colorOf(s.color)
        ctx.fillRect(xStart + si * subW, yTop, subW, bh)
      })
    }
  }
  ctx.globalAlpha = 1
}

interface ColumnBucket {
  x: number
  t: number
  lastT: number
  sum: number
  n: number
  endsWithGap: boolean
}

function drawSteppedSeries(
  ctx: CanvasRenderingContext2D,
  g: GridMetrics,
  times: readonly number[],
  series: readonly Series[],
  maxGap: number,
  stepMs: number | undefined,
  fill: boolean,
  colorOf: ColorResolver,
): void {
  // Faint series first, primary series on top.
  const order = series.map((s, index) => ({ s, index })).reverse()
  const layers = [...order.filter(o => o.s.dim), ...order.filter(o => !o.s.dim)]
  const firstPrimary = series.findIndex(s => !s.dim)

  layers.forEach(({ s, index }) => {
    const cols: ColumnBucket[] = []
    times.forEach((t, i) => {
      const x = g.colOf(t)
      const v = s.values[i]
      let last = cols.at(-1)
      if (!last || last.x !== x) {
        cols.push(last = { x, t, lastT: t, sum: 0, n: 0, endsWithGap: false })
      }
      last.lastT = t
      if (v === null || v === undefined || !Number.isFinite(v)) {
        last.endsWithGap = true
      }
      else {
        last.sum += v
        last.n++
        last.endsWithGap = false
      }
    })

    ctx.fillStyle = colorOf(s.color)
    const lineAlpha = s.dim ? 0.42 : 1
    ctx.globalAlpha = lineAlpha
    const dither = fill && index === firstPrimary && !s.dim

    const drawSegment = (x: number, y: number, width: number) => {
      ctx.fillRect(x, y, width, 1)
      if (!dither) return
      ctx.globalAlpha = 0.42
      for (let cx = x; cx < x + width && cx < g.W; cx++) {
        for (let cy = y + 1 + ((cx + y + 1) % 2); cy < g.H; cy += 2) {
          ctx.fillRect(cx, cy, 1, 1)
        }
      }
      ctx.globalAlpha = lineAlpha
    }

    for (let i = 0; i < cols.length; i++) {
      const a = cols[i]!
      if (!a.n) continue
      const ya = g.rowOf(a.sum / a.n)
      const b = cols[i + 1]
      const continuous = Boolean(b && b.n && !a.endsWithGap && (b.t - a.lastT) <= maxGap)
      if (continuous && b) {
        drawSegment(a.x, ya, Math.max(1, b.x - a.x))
        const yb = g.rowOf(b.sum / b.n)
        ctx.fillRect(b.x, Math.min(ya, yb), 1, Math.abs(yb - ya) + 1)
      }
      else {
        // Isolated observed bucket before a gap: draw a crisp visible dot/bucket tick.
        const bucketPx = stepMs ? Math.max(1, Math.min(4, Math.floor((stepMs / g.span) * g.W))) : 1
        drawSegment(a.x, ya, bucketPx)
      }
    }
    ctx.globalAlpha = 1
  })
}

/**
 * Render an 8-bit pixel chart onto `canvas` at logical pixel size `options.px`.
 * Pure Canvas 2D renderer with zero Vue or store dependencies.
 */
export function drawPixelChart(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  options: ChartDrawOptions,
  resolveColor?: ColorResolver,
): void {
  if (!cssWidth || !cssHeight) return
  const W = Math.max(1, Math.floor(cssWidth / options.px))
  const H = Math.max(1, Math.floor(cssHeight / options.px))
  canvas.width = W
  canvas.height = H
  canvas.style.width = `${W * options.px}px`
  canvas.style.height = `${H * options.px}px`
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, W, H)
  const colorOf = resolveColor ?? createCssColorResolver(getComputedStyle(canvas))

  if (options.axes) drawGridlines(ctx, W, H, colorOf)
  if (!options.times.length) return

  const span = options.to - options.from || 1
  const safeTop = options.top > 0 ? options.top : 1
  const metrics: GridMetrics = {
    W,
    H,
    from: options.from,
    to: options.to,
    span,
    colOf: t => Math.max(0, Math.min(W - 1, Math.round(((t - options.from) / span) * (W - 1)))),
    rowOf: v => (H - 1) - Math.round(Math.min(1, Math.max(0, v / safeTop)) * (H - 1)),
  }

  if (options.bands?.length && options.mode === 'step') {
    drawRangeBands(ctx, metrics, options.times, options.bands, options.maxGap, options.stepMs, colorOf)
  }

  if (options.mode === 'bar') {
    drawBars(ctx, metrics, options.times, options.series, options.stacked, colorOf)
    return
  }

  drawSteppedSeries(ctx, metrics, options.times, options.series, options.maxGap, options.stepMs, options.fill, colorOf)
}

import { DAY, type Meta, type Reading } from '../contract/bling'
import { runs, known, type Timed } from '../domain/timeline'
import { time, num, speed } from './format'
import { niceAxis, pctCeil, rateLabel } from './scale'
import { monotonePath, type Pt } from './smooth'

export interface Trace {
  label: string
  color: string
  points: Timed[]
  band?: [number, Reading, Reading][]
}
export interface Axis {
  meta: Meta
  step: number
  dates?: Map<number, string>
}
export type Unit = '%' | 'cpu' | 'bytes' | 'count' | 'ms' | 'ms²' | 'MiB' | ''
export interface Model {
  lines: Trace[]
  axis: Axis
  unit: Unit
  bars?: boolean
}
export const valueLabel = (v: Reading, unit: Unit) =>
  unit === 'bytes'
    ? speed(v)
    : num(
        v,
        unit === 'ms²' ? 4 : 2,
        unit === 'count' ? '' : unit === 'cpu' || unit === '%' ? '%' : unit ? ' ' + unit : '',
      )
export const colorOf = (key: string) => (key.startsWith('#') ? key : `var(--${key})`)
const shortDate = (a: Axis, t: number) =>
  a.dates?.get(t)?.slice(5) ??
  (a.meta.to_ms - a.meta.from_ms > 36 * 3600000 ? time(t).slice(5, 13) + 'h' : time(t).slice(11, 16))

// Preserve node day labels. Position them relative to the returned local midnight, never the viewer's midnight.
export function calendarAxis(meta: Meta, days: string[], offset = 0): Axis {
  const start = meta.from_ms,
    end = meta.to_ms
  const a = Math.round((start + offset) / DAY) * DAY
  const count = Math.max(0, Math.min(367, Math.round((end - start) / DAY)))
  let first = a
  if (days.length) {
    first = Math.min(first, Date.parse(days[0] + 'T00:00:00Z'))
    first = Math.max(first, Date.parse(days.at(-1) + 'T00:00:00Z') - (count - 1) * DAY)
  }
  const dates = new Map<number, string>()
  for (let i = 0; i < count; i++)
    dates.set(start + i * DAY, new Date(first + i * DAY).toISOString().slice(0, 10))
  return { meta, dates, step: DAY }
}

export function paint(canvas: HTMLCanvasElement, { axis, lines, unit, bars }: Model, cursor: Reading) {
  const g = canvas.getContext('2d')!,
    w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = w * dpr
  canvas.height = h * dpr
  g.scale(dpr, dpr)
  const style = getComputedStyle(canvas)
  const color = (name: string) =>
    name.startsWith('#') ? name : style.getPropertyValue('--' + name).trim() || '#70839d'
  const { from_ms: start, to_ms: end } = axis.meta,
    step = axis.step
  if (start >= end || step <= 0) return
  const maxValue = lines.reduce((top, line) => {
    for (const [t, v] of line.points) if (known(v) && t >= start && t < end) top = Math.max(v, top)
    if (line.band)
      for (const [t, , v] of line.band) if (known(v) && t >= start && t < end) top = Math.max(v, top)
    return top
  }, 0)
  const max = unit === '%' ? 100 : unit === 'cpu' ? pctCeil([[0, maxValue]]) : null
  const scale = max
    ? { max, step: max / 4, unit: 1 }
    : niceAxis(maxValue, { bytes: unit === 'bytes', integer: unit === 'count' })
  const labels = Array.from({ length: Math.round(scale.max / scale.step) + 1 }, (_, i) => {
    const tick = i * scale.step
    return unit === 'bytes' ? rateLabel(tick, scale.unit, w < 420) : valueLabel(tick, unit)
  })
  g.font = '10px ' + style.getPropertyValue('--fm')
  const left = Math.max(46, ...labels.map((l) => Math.ceil(g.measureText(l).width) + 14)),
    right = 10,
    top = 10,
    bottom = h - 22
  const width = Math.max(w - right - left, 1),
    height = bottom - top
  const x = (t: number) => left + (width * (t - start)) / (end - start),
    y = (v: number) => bottom - (height * v) / scale.max
  const pitch = (width * step) / (end - start)
  g.textBaseline = 'middle'
  g.textAlign = 'right'
  g.fillStyle = color('ink4')
  g.strokeStyle = color('line')
  labels.forEach((label, i) => {
    const y1 = Math.round(y(i * scale.step)) + 0.5
    g.fillText(label, left - 8, y1)
    g.setLineDash(i ? [2, 4] : [])
    g.beginPath()
    g.moveTo(left, y1)
    g.lineTo(w - right, y1)
    g.stroke()
  })
  g.setLineDash([])
  g.textBaseline = 'top'
  const buckets = Math.ceil((end - start) / step),
    marks = Math.min(buckets - 1, 4, Math.max(1, Math.floor(width / 110)))
  for (let i = 0; i <= marks; i++) {
    const t = start + step * Math.round(((buckets - 1) * i) / (marks || 1))
    g.textAlign = !i ? 'left' : i === marks ? 'right' : 'center'
    g.fillText(shortDate(axis, t), !i ? left : i === marks ? w - right : x(t), bottom + 8)
  }
  const active = cursor != null && cursor >= start && cursor < end ? cursor : null
  g.save()
  g.beginPath()
  g.rect(left - 3, top - 4, width + 6, height + 8)
  g.clip()
  function path(points: Pt[], move: boolean) {
    if (unit === 'ms') monotonePath(g, points, move)
    else
      points.forEach(([px, py], i) => {
        if (move && !i) g.moveTo(px, py)
        else g.lineTo(px, py)
      })
  }
  for (const [index, line] of lines.entries()) {
    const ink = color(line.color)
    g.fillStyle = ink
    g.strokeStyle = ink
    g.lineJoin = 'round'
    g.lineWidth = 1.6
    if (bars) {
      const size = (pitch * 0.79) / lines.length
      for (const [t, v] of line.points)
        if (known(v) && t >= start && t < end) {
          g.globalAlpha = active === t ? 1 : 0.82
          g.fillRect(
            x(t) + pitch * 0.1 + size * index,
            y(v),
            Math.max(0.6, size - 0.8),
            v === 0 ? 1 : bottom - y(v),
          )
        }
      g.globalAlpha = 1
      continue
    }
    if (line.band) {
      const limits = new Map(line.band.map(([t, , upper]) => [t, upper]))
      const lower: Timed[] = line.band.map(([t, lo, hi]) => [t, known(hi) ? lo : null])
      g.globalAlpha = 0.13
      for (const part of runs(lower, step, axis.meta)) {
        g.beginPath()
        path(
          part.map(([t, v]) => [x(t), y(v)]),
          true,
        )
        for (const [t] of part.reverse()) g.lineTo(x(t), y(limits.get(t)!))
        g.closePath()
        g.fill()
      }
      g.globalAlpha = 1
    }
    for (const seg of runs(line.points, step, axis.meta)) {
      const px: Pt[] = seg.map(([t, v]) => [x(t), y(v)])
      if (px.length === 1) {
        g.beginPath()
        g.arc(px[0][0], px[0][1], 2.2, 0, 2 * Math.PI)
        g.fill()
        continue
      }
      if (!line.band && lines.length < 4) {
        g.save()
        g.globalAlpha = 0.15
        const grad = g.createLinearGradient(0, top, 0, bottom)
        grad.addColorStop(0, ink)
        grad.addColorStop(1, 'transparent')
        g.fillStyle = grad
        g.beginPath()
        g.moveTo(px[0][0], bottom)
        path(px, false)
        g.lineTo(px.at(-1)![0], bottom)
        g.fill()
        g.restore()
      }
      g.beginPath()
      path(px, true)
      g.stroke()
    }
    if (active != null) {
      const v = line.points.find(([t]) => t === active)?.[1]
      if (known(v)) {
        g.beginPath()
        g.arc(x(active), y(v), 3, 0, 2 * Math.PI)
        g.fill()
      }
    }
  }
  if (active != null) {
    const pos = x(active) + (bars ? pitch / 2 : 0)
    g.lineWidth = 1
    g.setLineDash([2, 3])
    g.strokeStyle = color('ink3')
    g.beginPath()
    g.moveTo(pos, top)
    g.lineTo(pos, bottom)
    g.stroke()
  }
  g.restore()
  return {
    time: (position: number) =>
      start + step * Math.min(buckets - 1, Math.max(0, Math.floor((position - left) / pitch))),
    left: active != null ? x(active) : 0,
  }
}

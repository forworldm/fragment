export const BASE_W = 960
export const BASE_H = 480
const LAT_MIN = -60
const LAT_MAX = 83

export interface Point {
  x: number
  y: number
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
export function project(lat: number, lng: number): Point {
  lat = Math.max(LAT_MIN, Math.min(LAT_MAX, lat))
  return {
    x: ((lng + 180) / 360) * BASE_W,
    y: (BASE_H * (merc(LAT_MAX) - merc(lat))) / (merc(LAT_MAX) - merc(LAT_MIN)),
  }
}

export interface FitOptions {
  aspect?: number
  minAspect?: number
  pad?: number
  minWidth?: number
}
export function fitView(points: Point[], o: FitOptions = {}): Rect {
  const aspect = o.aspect ?? 2.3,
    minAspect = o.minAspect ?? 2,
    minWidth = o.minWidth ?? 210
  if (!points.length) {
    const h = BASE_W / aspect
    return { x: 0, y: Math.max(0, (BASE_H - h) / 2 - 16), w: BASE_W, h }
  }
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  let x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys)
  const pad = o.pad ?? Math.max(24, 0.07 * Math.max(x1 - x0, y1 - y0))
  x0 -= pad
  x1 += pad
  y0 -= pad
  y1 += pad
  let w = Math.max(x1 - x0, minWidth),
    h = y1 - y0
  if (w / h < aspect) w = h * aspect
  else h = w / aspect
  if (w > BASE_W) {
    w = BASE_W
    h = Math.min(Math.max(y1 - y0, BASE_W / aspect), BASE_W / minAspect, BASE_H)
  }
  if (h > BASE_H) h = BASE_H
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2
  const x = Math.max(0, Math.min(BASE_W - w, cx - w / 2)),
    y = Math.max(0, Math.min(BASE_H - h, cy - h / 2))
  return { x, y, w, h }
}
export function toScreen(p: Point, view: Rect, width: number): Point {
  const k = width / view.w
  return { x: (p.x - view.x) * k, y: (p.y - view.y) * k }
}

export interface MapZoom {
  z: number
  c: Point
}
export const ZOOM_MIN_WIDTH = 20
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export function zoomRange(auto: Rect): [number, number] {
  const out = Math.max(auto.w / BASE_W, auto.h / BASE_H)
  return [Math.min(1, out), Math.max(1, auto.w / ZOOM_MIN_WIDTH)]
}
export function zoomedView(auto: Rect, zoom: MapZoom | null): Rect {
  if (!zoom) return auto
  const [lo, hi] = zoomRange(auto),
    z = clamp(zoom.z, lo, hi),
    w = Math.min(BASE_W, auto.w / z),
    h = Math.min(BASE_H, auto.h / z)
  return {
    x: clamp(zoom.c.x - w / 2, 0, BASE_W - w),
    y: clamp(zoom.c.y - h / 2, 0, BASE_H - h),
    w,
    h,
  }
}
function settle(auto: Rect, zoom: MapZoom): MapZoom {
  const v = zoomedView(auto, zoom)
  return { z: auto.w / v.w, c: { x: v.x + v.w / 2, y: v.y + v.h / 2 } }
}
export function zoomAt(auto: Rect, zoom: MapZoom | null, factor: number, at: Point, width: number): MapZoom {
  const v = zoomedView(auto, zoom),
    [lo, hi] = zoomRange(auto),
    z = clamp((auto.w / v.w) * factor, lo, hi),
    w = auto.w / z,
    h = auto.h / z,
    before = v.w / width,
    after = w / width,
    p = { x: v.x + at.x * before, y: v.y + at.y * before }
  return settle(auto, { z, c: { x: p.x - at.x * after + w / 2, y: p.y - at.y * after + h / 2 } })
}
export function panBy(auto: Rect, zoom: MapZoom | null, dx: number, dy: number, width: number): MapZoom {
  const v = zoomedView(auto, zoom),
    k = v.w / width
  return settle(auto, { z: auto.w / v.w, c: { x: v.x + v.w / 2 - dx * k, y: v.y + v.h / 2 - dy * k } })
}

export function arcControl(a: Point, b: Point, bend = 0.2): Point {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.hypot(dx, dy) || 1
  let nx = -dy / d,
    ny = dx / d
  if (Math.abs(ny) < 0.2 ? nx > 0 : ny > 0) {
    nx = -nx
    ny = -ny
  }
  return { x: (a.x + b.x) / 2 + nx * d * bend, y: (a.y + b.y) / 2 + ny * d * bend }
}
export function arcApex(a: Point, b: Point, bend = 0.2): Point {
  const c = arcControl(a, b, bend)
  return { x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y }
}
export function arcPath(a: Point, b: Point, bend = 0.2): string {
  const c = arcControl(a, b, bend),
    n = (v: number) => v.toFixed(1)
  return `M${n(a.x)} ${n(a.y)}Q${n(c.x)} ${n(c.y)} ${n(b.x)} ${n(b.y)}`
}

export interface LabelPoint extends Point {
  id: string
  code: string
  name: string
}
export interface PlacedLabel extends Rect {
  ids: string[]
  text: string
  count: number
  hidden?: boolean
}
export interface LabelOptions {
  radius?: number
  height?: number
  gap?: number
  measure?: (text: string) => number
  avoid?: Rect[]
  bounds?: Rect
}
export function approxWidth(text: string, size = 10.5): number {
  let w = 0
  for (const ch of text) w += /[　-鿿＀-￯]/.test(ch) ? size : size * 0.62
  return w
}
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}
export function labelText(members: LabelPoint[]): string {
  const counts = new Map<string, number>()
  for (const m of members) if (m.code && m.code !== '--') counts.set(m.code, (counts.get(m.code) || 0) + 1)
  const codes = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!)
  const head = codes.length
    ? codes.slice(0, 4).join(' · ') + (codes.length > 4 ? ' +' + (codes.length - 4) : '')
    : members.length === 1
      ? members[0].name.slice(0, 14)
      : '··'
  return `${head} ${members.length}`
}
interface Group {
  members: LabelPoint[]
  x: number
  y: number
}
const groupOf = (members: LabelPoint[]): Group => ({
  members,
  x: members.reduce((a, m) => a + m.x, 0) / members.length,
  y: members.reduce((a, m) => a + m.y, 0) / members.length,
})
const gap2 = (a: Group, b: Group) => Math.hypot(a.x - b.x, a.y - b.y)

export function clusterLabels(points: LabelPoint[], o: LabelOptions = {}): PlacedLabel[] {
  const radius = o.radius ?? 30
  let groups = points.map((p) => groupOf([p]))
  for (;;) {
    let best: [number, number, number] | null = null
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const d = gap2(groups[i], groups[j])
        if (d < radius && (!best || d < best[2])) best = [i, j, d]
      }
    if (!best) break
    const [i, j] = best
    groups = groups
      .filter((_, k) => k !== i && k !== j)
      .concat(groupOf([...groups[i].members, ...groups[j].members]))
  }
  for (let round = 0; ; round++) {
    const placed = placeLabels(groups, points, o)
    const lost = placed.findIndex((l) => l.hidden)
    if (lost < 0 || round > points.length) return placed.map((l) => l.label)
    const g = placed[lost].group,
      near = groups.filter((x) => x !== g).sort((a, b) => gap2(a, g) - gap2(b, g))[0]
    if (!near || gap2(near, g) > radius * 4) return placed.map((l) => l.label)
    groups = groups.filter((x) => x !== g && x !== near).concat(groupOf([...g.members, ...near.members]))
  }
}
function placeLabels(
  groups: Group[],
  points: LabelPoint[],
  o: LabelOptions,
): { group: Group; label: PlacedLabel; hidden: boolean }[] {
  const h = o.height ?? 14,
    gap = o.gap ?? 6,
    measure = o.measure ?? ((t) => approxWidth(t))
  const dots: Rect[] = points.map((p) => ({ x: p.x - 4, y: p.y - 4, w: 8, h: 8 }))
  const taken: Rect[] = [...(o.avoid || [])]
  const inside = (r: Rect) =>
    !o.bounds ||
    (r.x >= o.bounds.x &&
      r.y >= o.bounds.y &&
      r.x + r.w <= o.bounds.x + o.bounds.w &&
      r.y + r.h <= o.bounds.y + o.bounds.h)
  return [...groups]
    .sort((a, b) => b.members.length - a.members.length || a.x - b.x)
    .map((g) => ({ group: g, label: placeOne(g) }))
    .map((x) => ({ ...x, hidden: !!x.label.hidden }))
  function placeOne(g: Group): PlacedLabel {
    const text = labelText(g.members),
      w = measure(text)
    const xs = g.members.map((m) => m.x),
      ys = g.members.map((m) => m.y)
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys),
      cx = (x0 + x1) / 2,
      cy = (y0 + y1) / 2
    const own = new Set(g.members.map((m) => m.id))
    const spots: Point[] = [
      { x: x1 + gap, y: cy - h / 2 },
      { x: x1 + gap / 2, y: y1 + gap / 2 },
      { x: cx - w / 2, y: y1 + gap },
      { x: x0 - gap - w, y: cy - h / 2 },
      { x: cx - w / 2, y: y0 - gap - h },
      { x: x1 + gap / 2, y: y0 - gap / 2 - h },
      { x: x0 - gap / 2 - w, y: y1 + gap / 2 },
      { x: x0 - gap / 2 - w, y: y0 - gap / 2 - h },
    ]
    for (const scale of [1, 2.2])
      for (const s of spots) {
        const r = {
          x: s.x + (s.x >= x1 ? gap * (scale - 1) : s.x + w <= x0 ? -gap * (scale - 1) : 0),
          y: s.y + (s.y >= y1 ? gap * (scale - 1) : s.y + h <= y0 ? -gap * (scale - 1) : 0),
          w,
          h,
        }
        if (inside(r) && !taken.some((t) => overlaps(r, t)) && !dots.some((t) => overlaps(r, t))) {
          taken.push(r)
          return { ...r, ids: [...own], text, count: g.members.length }
        }
      }
    return { x: cx, y: cy, w: 0, h: 0, ids: [...own], text, count: g.members.length, hidden: true }
  }
}

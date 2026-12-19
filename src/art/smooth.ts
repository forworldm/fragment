export type Pt = [number, number]

// Shape-preserving cubic interpolation through original bucket values.
const sign = (v: number) => (v < 0 ? -1 : 1)
function slope3(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): number {
  const h0 = x1 - x0,
    h1 = x2 - x1,
    s0 = (y1 - y0) / h0,
    s1 = (y2 - y1) / h1,
    p = (s0 * h1 + s1 * h0) / (h0 + h1)
  return (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0
}
export function monotoneSegments(pts: Pt[]): number[][] {
  const p = pts.filter((q, i) => i === 0 || q[0] > pts[i - 1][0])
  const n = p.length
  if (n < 2) return []
  if (n === 2) return [[p[0][0], p[0][1], p[0][0], p[0][1], p[1][0], p[1][1], p[1][0], p[1][1]]]
  const t = new Array<number>(n)
  for (let i = 1; i < n - 1; i++)
    t[i] = slope3(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1], p[i + 1][0], p[i + 1][1])
  const end = (h: number, s: number, ti: number) => (h ? (3 * s - ti) / 2 : ti)
  t[0] = end(p[1][0] - p[0][0], (p[1][1] - p[0][1]) / (p[1][0] - p[0][0]), t[1])
  t[n - 1] = end(p[n - 1][0] - p[n - 2][0], (p[n - 1][1] - p[n - 2][1]) / (p[n - 1][0] - p[n - 2][0]), t[n - 2])
  const out: number[][] = []
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = p[i],
      [x1, y1] = p[i + 1],
      d = (x1 - x0) / 3
    out.push([x0, y0, x0 + d, y0 + d * t[i], x1 - d, y1 - d * t[i + 1], x1, y1])
  }
  return out
}
export function monotonePath(g: CanvasRenderingContext2D, pts: Pt[], move = true) {
  const segs = monotoneSegments(pts)
  if (!segs.length) {
    if (pts.length) move ? g.moveTo(pts[0][0], pts[0][1]) : g.lineTo(pts[0][0], pts[0][1])
    return
  }
  move ? g.moveTo(segs[0][0], segs[0][1]) : g.lineTo(segs[0][0], segs[0][1])
  for (const s of segs) g.bezierCurveTo(s[2], s[3], s[4], s[5], s[6], s[7])
}

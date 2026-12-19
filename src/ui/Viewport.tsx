import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { panBy, zoomAt, zoomRange, zoomedView, type MapZoom, type Point, type Rect } from '../art/sky/camera'
import { useWidth } from './Floating'

type Props = { auto: Rect; empty: boolean; draw: (width: number, view: Rect) => ReactNode }
export function Viewport({ auto, empty, draw }: Props) {
  const { ref, width } = useWidth()
  const [zoom, move] = useState<MapZoom | null>(null),
    [hint, show] = useState(false),
    [dragging, drag] = useState(false)
  const pointers = useRef(new Map<number, Point>()),
    moved = useRef(false),
    origin = useRef<Point | null>(null)
  const view = zoomedView(auto, zoom),
    level = auto.w / view.w
  const [min, max] = zoomRange(auto)
  const local = (e: { clientX: number; clientY: number }) => {
    const box = ref.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const center = { x: width / 2, y: (width * view.h) / view.w / 2 }
  const enlarge = (factor: number, target = center) => move((z) => zoomAt(auto, z, factor, target, width))
  useEffect(() => {
    const el = ref.current!
    const wheel = (e: WheelEvent) => {
      if (empty || !width) return
      if (!e.ctrlKey && !e.metaKey) {
        show(true)
        return
      }
      e.preventDefault()
      show(false)
      const unit = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
      enlarge(Math.exp(-Math.max(-60, Math.min(60, unit)) / 150), local(e))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [auto, width, empty])
  useEffect(() => {
    if (hint) {
      const t = setTimeout(() => show(false), 1300)
      return () => clearTimeout(t)
    }
  }, [hint])
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || empty) return
    const at = local(e)
    if (!pointers.current.size) {
      moved.current = false
      origin.current = at
    }
    pointers.current.set(e.pointerId, at)
  }
  function change(e: PointerEvent<HTMLDivElement>) {
    const pts = pointers.current,
      last = pts.get(e.pointerId)
    if (!last || !origin.current || !width) return
    const at = local(e),
      other = [...pts].find(([id]) => id !== e.pointerId)?.[1]
    if (!other && e.pointerType === 'touch' && level <= 1) return
    if (!other && !moved.current && dist(at, origin.current) < 4) return
    pts.set(e.pointerId, at)
    moved.current = true
    drag(true)
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId)
    if (other) {
      const mid = { x: (other.x + last.x) / 2, y: (other.y + last.y) / 2 }
      const scale = dist(at, other) / Math.max(1, dist(last, other))
      move((z) =>
        panBy(auto, zoomAt(auto, z, scale, mid, width), (at.x - last.x) / 2, (at.y - last.y) / 2, width),
      )
    } else move((z) => panBy(auto, z, at.x - last.x, at.y - last.y, width))
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId)
    if (!pointers.current.size) {
      origin.current = null
      drag(false)
    }
  }
  function double(e: MouseEvent) {
    if (empty || (e.target as Element).closest('.sm-node')) return
    e.preventDefault()
    enlarge(e.shiftKey ? 0.5 : 2, local(e))
  }
  return (
    <div
      id="mapC"
      className={`sm-stage ${empty ? 'no-zoom' : ''} ${hint ? 'hint' : ''} ${dragging ? 'dragging' : ''} ${level > 1 ? 'zoomed' : ''}`}
    >
      <div className="sm-zoom" role="group" aria-label="星图缩放">
        <button
          data-zoom="in"
          title="放大"
          aria-label="放大"
          onClick={() => enlarge(1.6)}
          disabled={level >= max - 0.001}
        >
          +
        </button>
        <button
          data-zoom="out"
          title="缩小"
          aria-label="缩小"
          onClick={() => enlarge(1 / 1.6)}
          disabled={level <= min + 0.001}
        >
          −
        </button>
        <button data-zoom="reset" title="回到自动缩放" disabled={!zoom} onClick={() => move(null)}>
          复位
        </button>
      </div>
      <p className="sm-hint">按住 Ctrl 再滚动来缩放 · 拖动可平移</p>
      <div
        className="sm-map"
        ref={ref}
        onDoubleClick={double}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={down}
        onPointerMove={change}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) release(e)
        }}
        onClickCapture={(e) => {
          if (moved.current) {
            moved.current = false
            e.stopPropagation()
            e.preventDefault()
          }
        }}
      >
        {empty ? <p className="sm-empty">还没有可定位的节点</p> : width > 0 && draw(width, view)}
      </div>
    </div>
  )
}

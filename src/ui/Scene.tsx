import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { type Mood } from '../theatre/behavior'

export const moodClass = (m: Mood) => 'm-' + (m === 'call' ? 'alert' : m)
interface Scene {
  draw: (now: number) => void
  resize: () => void
  reduced: boolean
}
export function useScene<T extends Scene>(create: new (canvas: HTMLCanvasElement) => T, moving: boolean) {
  const canvas = useRef<HTMLCanvasElement>(null),
    scene = useRef<T | null>(null)
  useLayoutEffect(() => {
    const instance = (scene.current = new create(canvas.current!))
    const resizer = new ResizeObserver(() => instance.resize())
    resizer.observe(canvas.current!)
    let raf = 0,
      prev = 0
    const animate = (now: number) => {
      if (document.hidden) return
      if (now - prev >= (instance.reduced ? 500 : 33)) {
        prev = now
        instance.draw(now)
      }
      raf = requestAnimationFrame(animate)
    }
    const start = () => {
      cancelAnimationFrame(raf)
      if (!document.hidden) raf = requestAnimationFrame(animate)
    }
    document.addEventListener('visibilitychange', start)
    start()
    return () => {
      cancelAnimationFrame(raf)
      resizer.disconnect()
      document.removeEventListener('visibilitychange', start)
      scene.current = null
    }
  }, [create])
  useLayoutEffect(() => {
    if (scene.current) scene.current.reduced = !moving
  }, [moving])
  return { scene, canvas }
}
export function useSceneTip(id: string) {
  const [tip, show] = useState<{ x: number; y: number; content: ReactNode }>()
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && tip) {
      el.style.left =
        Math.max(4, Math.min(el.parentElement!.scrollWidth - el.offsetWidth - 4, tip.x - el.offsetWidth / 2)) +
        'px'
      el.style.top = Math.max(4, tip.y - el.offsetHeight - 14) + 'px'
    }
  }, [tip])
  useEffect(() => {
    const hide = () => show(undefined)
    window.addEventListener('blur', hide)
    return () => window.removeEventListener('blur', hide)
  }, [])
  return {
    tooltip: (
      <div id={id} ref={ref} className="scene-tip" hidden={!tip}>
        {tip?.content}
      </div>
    ),
    hide: () => show(undefined),
    show: (e: MouseEvent<HTMLCanvasElement>, content: ReactNode, pointer = true) => {
      e.currentTarget.style.cursor = content && pointer ? 'pointer' : 'default'
      show(content ? { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, content } : undefined)
    },
  }
}

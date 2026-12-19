import { useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, resize] = useState(0)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([e]) => resize(Math.round(e.contentRect.width)))
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}
export function useTip() {
  const [active, set] = useState<{ content: ReactNode; x: number; y: number }>()
  const box = useRef<HTMLDivElement>(null)
  function bind(content: ReactNode) {
    const on = (event: SyntheticEvent) => {
      const r = event.currentTarget.getBoundingClientRect()
      set({ content, x: r.x + r.width / 2, y: r.top })
    }
    const off = () => set(undefined)
    return { onMouseEnter: on, onMouseLeave: off, onFocus: on, onBlur: off }
  }
  useLayoutEffect(() => {
    const el = box.current
    if (!active || !el) return
    const w = el.offsetWidth,
      h = el.offsetHeight
    el.style.left = Math.max(8, Math.min(active.x - w / 2, innerWidth - w - 8)) + 'px'
    el.style.top =
      Math.max(8, Math.min(innerHeight - h - 8, active.y - h - 10 < 8 ? active.y + 30 : active.y - h - 10)) +
      'px'
    const clear = () => set(undefined)
    window.addEventListener('scroll', clear, true)
    return () => window.removeEventListener('scroll', clear, true)
  }, [active])
  return {
    bind,
    tip:
      active &&
      createPortal(
        <div className="nm-tip" role="tooltip" ref={box}>
          {active.content}
        </div>,
        document.body,
      ),
  }
}

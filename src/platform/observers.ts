export function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' ? document.hidden : false
}

export function observeVisibility(onChange: (hidden: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {}
  const handler = () => onChange(document.hidden)
  document.addEventListener('visibilitychange', handler)
  return () => document.removeEventListener('visibilitychange', handler)
}

export function observeResize(
  element: Element,
  onResize: (width: number, height: number) => void,
): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const observer = new ResizeObserver(([entry]) => {
    if (entry) onResize(entry.contentRect.width, entry.contentRect.height)
  })
  observer.observe(element)
  return () => observer.disconnect()
}

/** Watch `<html>` class changes (e.g. `.dark` / `.system-font`) without coupling widgets to theme stores. */
export function observeRootClass(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => {}
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/** Subscribe to viewport scroll (capture), resize, and Escape key to dismiss floating tooltips. */
export function observeTooltipDismiss(onDismiss: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onDismiss() }
  window.addEventListener('scroll', onDismiss, true)
  window.addEventListener('resize', onDismiss)
  window.addEventListener('keydown', onKey)
  return () => {
    window.removeEventListener('scroll', onDismiss, true)
    window.removeEventListener('resize', onDismiss)
    window.removeEventListener('keydown', onKey)
  }
}

export function clampTooltipPosition(
  pointerX: number,
  pointerY: number,
  tipWidth: number,
  tipHeight: number,
): { left: number, top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024
  return {
    left: Math.max(8, Math.min(pointerX + 12, vw - tipWidth - 8)),
    top: pointerY >= tipHeight + 20 ? pointerY - tipHeight - 12 : pointerY + 12,
  }
}

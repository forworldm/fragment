export interface PageLifecycle {
  onOnline(): void
  /** Return true to ask for confirmation before leaving (guards Ctrl+W on live terminals). */
  shouldWarnBeforeUnload(): boolean
  onPageHide(): void
}

export function observePageLifecycle(handlers: PageLifecycle): () => void {
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  window.addEventListener('online', () => handlers.onOnline(), options)
  window.addEventListener('pagehide', () => handlers.onPageHide(), options)
  window.addEventListener('beforeunload', (event) => {
    if (!handlers.shouldWarnBeforeUnload()) return
    event.preventDefault()
    event.returnValue = ''
  }, options)
  return () => listeners.abort()
}

/** Dismiss a popover on outside press (composedPath survives re-rendered targets) or Escape. */
export function observeOutsideDismiss(root: Element, onDismiss: (byKeyboard: boolean) => void): () => void {
  const listeners = new AbortController()
  const options = { signal: listeners.signal, capture: true }
  document.addEventListener('pointerdown', (event) => {
    if (!event.composedPath().includes(root)) onDismiss(false)
  }, options)
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    onDismiss(true)
  }, options)
  return () => listeners.abort()
}

export interface PageLifecycle {
  onOnline(): void
  /** The page came back to the foreground. */
  onVisible(): void
  /** Return true to ask for confirmation before leaving (guards Ctrl+W on live terminals). */
  shouldWarnBeforeUnload(): boolean
  onPageHide(): void
}

export function observePageLifecycle(handlers: PageLifecycle): () => void {
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  window.addEventListener('online', () => handlers.onOnline(), options)
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) handlers.onVisible()
    },
    options,
  )
  window.addEventListener('pagehide', () => handlers.onPageHide(), options)
  window.addEventListener(
    'beforeunload',
    (event) => {
      if (!handlers.shouldWarnBeforeUnload()) return
      event.preventDefault()
      event.returnValue = ''
    },
    options,
  )
  return () => listeners.abort()
}

/**
 * Dismiss a popover on outside press (composedPath survives re-rendered targets) or Escape.
 * `inside` lists every root that belongs to it: the trigger and the panel may live in different trees.
 */
export function observeOutsideDismiss(
  inside: () => (Element | null)[],
  onDismiss: (byKeyboard: boolean) => void,
): () => void {
  const listeners = new AbortController()
  const options = { signal: listeners.signal, capture: true }
  document.addEventListener(
    'pointerdown',
    (event) => {
      const path = event.composedPath()
      if (!inside().some((root) => root && path.includes(root))) onDismiss(false)
    },
    options,
  )
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      onDismiss(true)
    },
    options,
  )
  return () => listeners.abort()
}

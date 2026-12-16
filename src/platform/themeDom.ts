const DARK_QUERY = '(prefers-color-scheme: dark)'

export function readSystemDark(): boolean {
  if (typeof matchMedia !== 'function') return false
  return matchMedia(DARK_QUERY).matches
}

/** Subscribe to OS dark-mode changes. Returns an unsubscribe callback. */
export function watchSystemDark(onChange: (isDark: boolean) => void): () => void {
  if (typeof matchMedia !== 'function') return () => {}
  const mql = matchMedia(DARK_QUERY)
  const handler = () => onChange(mql.matches)
  mql.addEventListener('change', handler)
  return () => mql.removeEventListener('change', handler)
}

export function applyDarkClass(isDark: boolean): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', isDark)
  }
}

export function readFaviconHref(fallback = './favicon.svg'): string {
  if (typeof document === 'undefined') return fallback
  return document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.getAttribute('href') || fallback
}

export function setDocumentTitle(title: string): void {
  if (typeof document !== 'undefined') {
    document.title = title
  }
}

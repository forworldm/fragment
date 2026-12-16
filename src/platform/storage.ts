/** Safe localStorage helpers (no-op in private mode or non-browser runtimes). */
export function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  }
  catch {
    return null
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  }
  catch { /* private mode */ }
}

export function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key)
  }
  catch { /* private mode */ }
}

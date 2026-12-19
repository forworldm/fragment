const prefix = 'nm-'
export function get(key: string, fallback = '', session = false) {
  try {
    return (session ? sessionStorage : localStorage).getItem(prefix + key) ?? fallback
  } catch {
    return fallback
  }
}
export function put(key: string, value: string, session = false) {
  try {
    ;(session ? sessionStorage : localStorage).setItem(prefix + key, value)
  } catch {
    /* Storage can be disabled. */
  }
}
export function saved<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(get(key)) ?? fallback
  } catch {
    return fallback
  }
}

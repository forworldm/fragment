/** Paths relative to the API root. */
export const AUTH_API = {
  login: 'auth/login',
  me: 'auth/me',
  logout: 'auth/logout',
  logoutAll: 'auth/logout-all',
} as const

export const AUTH_MAX_LOGIN_BYTES = 4_096
export const AUTH_STALE_MS = 60_000

export const LOGOUT_ALL_CONFIRM_MS = 3_000

export interface AuthFailure {
  code: string
  status: number
  retryAfter: string | null
}

export interface AuthIdentity {
  username: string
  idleExpiresMs: number | null
  expiresMs: number | null
}

export interface AuthState extends AuthIdentity {
  kind: 'unknown' | 'anonymous' | 'authenticated' | 'disabled'
  busy: boolean
  checking: boolean
  error: AuthFailure | null
  notice: '' | 'logout_all_unconfirmed'
}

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

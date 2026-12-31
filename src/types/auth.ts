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

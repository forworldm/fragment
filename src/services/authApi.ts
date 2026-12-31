/** Website-session HTTP client. Cookies are browser-managed: never read, stored or forwarded here. */
import { DEFAULT_API_ROOT } from '../config/apiRoot.ts'
import { AUTH_API, AUTH_MAX_LOGIN_BYTES } from '../config/auth.ts'
import type { AuthFailure, AuthIdentity } from '../types/auth.ts'

export class AuthError extends Error implements AuthFailure {
  readonly code: string
  readonly status: number
  readonly retryAfter: string | null

  constructor(code: string, status = 0, retryAfter: string | null = null) {
    super(code)
    this.name = 'AuthError'
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
  }
}

async function request(url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  let res: Response
  let text: string
  try {
    res = await fetchImpl(url, { credentials: 'same-origin', cache: 'no-store', ...init })
    text = await res.text()
  }
  catch {
    throw new AuthError('network')
  }
  let body: { data?: unknown, code?: unknown } | null = null
  if (text && (res.headers.get('content-type') ?? '').includes('json')) {
    try { body = JSON.parse(text) }
    catch { body = null }
  }
  if (res.ok) {
    if (!body?.data || typeof body.data !== 'object') throw new AuthError('bad_response', res.status)
    return body.data as Record<string, unknown>
  }
  // Only a strictly empty 403 means "auth routes are not registered".
  if (res.status === 403 && text === '') throw new AuthError('auth_disabled', 403)
  const code = typeof body?.code === 'string' ? body.code : 'http'
  throw new AuthError(code, res.status, res.headers.get('retry-after'))
}

export interface AuthApi {
  login(username: string, password: string): Promise<{ username: string }>
  fetchMe(): Promise<AuthIdentity>
  logout(): Promise<void>
  logoutAll(): Promise<void>
}

const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

export function createAuthApi(
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  getRoot: () => string = () => DEFAULT_API_ROOT,
): AuthApi {
  const url = (path: string) => `${getRoot()}${path}`
  return {
    /** Credentials are sent verbatim: no trimming, hashing or rewriting. */
    async login(username, password) {
      if (!username || !password) throw new AuthError('invalid_request', 400)
      const body = JSON.stringify({ username, password })
      if (new TextEncoder().encode(body).byteLength > AUTH_MAX_LOGIN_BYTES) {
        throw new AuthError('payload_too_large', 413)
      }
      const data = await request(
        url(AUTH_API.login),
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
        fetchImpl,
      )
      if (typeof data.username !== 'string' || !data.username) throw new AuthError('bad_response', 200)
      return { username: data.username }
    },
    async fetchMe() {
      const { username, idle_expires_ms: idle, expires_ms: expires } = await request(url(AUTH_API.me), { method: 'GET' }, fetchImpl)
      if (typeof username !== 'string' || !username || !isTime(idle) || !(expires === null || isTime(expires))) {
        throw new AuthError('bad_response', 200)
      }
      return { username, idleExpiresMs: idle, expiresMs: expires }
    },
    async logout() {
      const data = await request(url(AUTH_API.logout), { method: 'POST' }, fetchImpl)
      if (data.ok !== true) throw new AuthError('bad_response', 200)
    },
    async logoutAll() {
      const data = await request(url(AUTH_API.logoutAll), { method: 'POST' }, fetchImpl)
      if (!isTime(data.revoked)) throw new AuthError('bad_response', 200)
    },
  }
}

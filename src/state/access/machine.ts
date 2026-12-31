/** Website identity state machine. Events fire only when the server confirmed a user action. */
import { AUTH_STALE_MS, type AuthState } from '../../contract/access'
import { AuthError, type AuthApi } from '../../io/access'

const EMPTY = { username: '', idleExpiresMs: null, expiresMs: null }

export const initialAuthState = (): AuthState => ({
  kind: 'unknown',
  ...EMPTY,
  busy: false,
  checking: false,
  error: null,
  notice: '',
})

export function createAuthSession({
  api,
  now = () => Date.now(),
  onChange = () => {},
  onEvent = () => {},
}: {
  api: AuthApi
  now?: () => number
  onChange?: (state: AuthState) => void
  onEvent?: (event: 'login' | 'logout') => void
}) {
  let state = initialAuthState()
  let generation = 0
  let pending: { generation: number; promise: Promise<void> } | null = null
  let checkedAt = 0

  function set(patch: Partial<AuthState>): void {
    state = { ...state, ...patch }
    onChange(state)
  }

  /** Passive check: updates the indicator only; stale results are discarded. */
  function refresh(): Promise<void> {
    if (state.busy) return Promise.resolve()
    if (pending?.generation === generation) return pending.promise
    const mine = generation
    set({ checking: true })
    const promise = api
      .fetchMe()
      .then(
        (identity) => {
          if (mine !== generation) return
          checkedAt = now()
          set({ kind: 'authenticated', ...identity, checking: false })
        },
        (err: unknown) => {
          if (mine !== generation) return
          checkedAt = now()
          const code = err instanceof AuthError ? err.code : ''
          if (code === 'unauthorized') set({ kind: 'anonymous', ...EMPTY, checking: false })
          else if (code === 'auth_disabled') set({ kind: 'disabled', ...EMPTY, checking: false })
          else set({ checking: false }) // transient failure keeps the known identity
        },
      )
      .finally(() => {
        if (pending?.promise === promise) pending = null
      })
    pending = { generation: mine, promise }
    return promise
  }

  async function mutate(action: () => Promise<void>): Promise<boolean> {
    if (state.busy) return false
    generation += 1
    set({ busy: true, error: null, notice: '', checking: false })
    try {
      await action()
      return true
    } catch (err) {
      const failure = err instanceof AuthError ? err : new AuthError('network')
      set({
        busy: false,
        error: { code: failure.code, status: failure.status, retryAfter: failure.retryAfter },
      })
      return false
    }
  }

  function signedOut(notice: AuthState['notice'] = ''): void {
    generation += 1
    set({ kind: 'anonymous', ...EMPTY, busy: false, error: null, notice })
  }

  async function signOut(everywhere: boolean): Promise<void> {
    const ok = await mutate(() => (everywhere ? api.logoutAll() : api.logout()))
    if (ok) {
      signedOut()
      onEvent('logout')
    } else if (everywhere && state.error?.code === 'unauthorized') {
      signedOut('logout_all_unconfirmed') // cannot claim other sessions were revoked
      onEvent('logout') // the current session is gone, so local credentials and data must be cleared
    }
  }

  return {
    get state() {
      return state
    },
    refresh,
    refreshIfStale() {
      if (now() - checkedAt >= AUTH_STALE_MS) void refresh()
    },
    async login(username: string, password: string): Promise<boolean> {
      const ok = await mutate(async () => {
        const user = await api.login(username, password)
        set({ kind: 'authenticated', ...EMPTY, ...user, busy: false })
      })
      if (ok) {
        onEvent('login')
        void refresh() // fills in expiry times
      } else if (state.error?.code === 'auth_disabled') set({ kind: 'disabled' })
      return ok
    },
    logout: () => signOut(false),
    logoutAll: () => signOut(true),
    clearError: () => set({ error: null, notice: '' }),
  }
}

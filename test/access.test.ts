import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthSession } from '../src/state/access/machine'
import { AuthError, createAuthApi, type AuthApi } from '../src/io/access'

const respond = (
  status: number,
  body = '',
  headers: Record<string, string> = { 'content-type': 'application/json' },
) => (async () => new Response(body, { status, headers })) as typeof fetch

test('auth API classifies failures; only an empty 403 means disabled', async () => {
  const code = async (fetchImpl: typeof fetch) =>
    createAuthApi(fetchImpl)
      .fetchMe()
      .catch((e: AuthError) => e.code)
  assert.equal(await code(respond(403, '', {})), 'auth_disabled')
  assert.equal(await code(respond(403, '<html/>', { 'content-type': 'text/html' })), 'http')
  assert.equal(await code(respond(401, '{"code":"unauthorized"}')), 'unauthorized')
  assert.equal(await code(respond(200, '{"data":{}}')), 'bad_response')
  assert.equal(
    await code((async () => {
      throw new TypeError()
    }) as typeof fetch),
    'network',
  )
})

test('credentials are sent verbatim with same-origin cookies', async () => {
  let seen: RequestInit | undefined
  const api = createAuthApi((async (_url, init) => {
    seen = init
    return new Response('{"data":{"username":" a "}}', { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch)
  await api.login(' a ', ' p ')
  assert.deepEqual([seen!.body, seen!.credentials], ['{"username":" a ","password":" p "}', 'same-origin'])
})

test('503 logout keeps the session; logoutAll 401 emits local sign-out without claiming global revocation', async () => {
  const events: string[] = []
  let logoutFails = true
  const api: AuthApi = {
    login: async (username, password) => {
      if (password !== 'ok') throw new AuthError('invalid_credentials', 401)
      return { username }
    },
    fetchMe: async () => {
      throw new AuthError('unauthorized', 401)
    },
    logout: async () => {
      if (logoutFails) throw new AuthError('auth_storage_unavailable', 503)
    },
    logoutAll: async () => {
      throw new AuthError('unauthorized', 401)
    },
  }
  const auth = createAuthSession({ api, onEvent: (e) => events.push(e) })
  await auth.refresh()
  assert.equal(auth.state.kind, 'anonymous')
  assert.equal(await auth.login('admin', 'no'), false)
  assert.equal(auth.state.error?.code, 'invalid_credentials')
  api.fetchMe = async () => ({ username: 'admin', idleExpiresMs: 1, expiresMs: null })
  assert.equal(await auth.login('admin', 'ok'), true)
  await auth.logout()
  assert.equal(auth.state.kind, 'authenticated')
  assert.deepEqual(events, ['login'])
  logoutFails = false
  await auth.logout()
  assert.deepEqual(events, ['login', 'logout'])
  await auth.login('admin', 'ok')
  await auth.logoutAll()
  assert.deepEqual([auth.state.kind, auth.state.notice], ['anonymous', 'logout_all_unconfirmed'])
  assert.deepEqual(events, ['login', 'logout', 'login', 'logout'])
})

test('logoutAll 503 keeps identity and does not request local cleanup', async () => {
  const events: string[] = []
  const auth = createAuthSession({
    api: {
      login: async (username) => ({ username }),
      fetchMe: async () => ({ username: 'admin', idleExpiresMs: 1, expiresMs: null }),
      logout: async () => {},
      logoutAll: async () => {
        throw new AuthError('auth_storage_unavailable', 503)
      },
    },
    onEvent: (event) => events.push(event),
  })
  await auth.login('admin', 'ok')
  await auth.logoutAll()
  assert.deepEqual([auth.state.kind, auth.state.error?.code], ['authenticated', 'auth_storage_unavailable'])
  assert.deepEqual(events, ['login'])
})

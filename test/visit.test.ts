import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createAuthSession } from '../src/state/access/machine'
import { createVisitCoordinator } from '../src/state/visit'
import { AuthError } from '../src/io/access'
import type { SshTabView } from '../src/contract/terminal'

function harness() {
  let tabs: SshTabView[] = [],
    checks = 0,
    paused = 0,
    resumed = 0,
    disconnected = 0
  let signed: boolean | 'disabled' = true,
    finish: (() => void) | undefined
  const reloads: boolean[] = []
  const identity = createAuthSession({
    api: {
      fetchMe: async () => {
        checks++
        await new Promise<void>((done) => {
          finish = done
        })
        if (signed === 'disabled') throw new AuthError('auth_disabled', 409)
        if (!signed) throw new AuthError('unauthorized', 401)
        return { username: 'admin', idleExpiresMs: null, expiresMs: null }
      },
      login: async () => ({ username: 'admin' }),
      logout: async () => {},
      logoutAll: async () => {},
    },
    onChange: () => visit.identityChanged(),
    onEvent: (event) => visit.confirmed(event),
  })
  const visit = createVisitCoordinator(
    identity,
    {
      tabs: () => tabs,
      pauseRecovery: () => {
        paused++
        visit.terminalsChanged()
      },
      resumeAfterLogin: () => {
        resumed++
      },
      disconnectAll: (options) => {
        assert.ok(options?.clearToken)
        disconnected++
      },
    },
    (clear) => reloads.push(clear),
  )
  return {
    identity,
    visit,
    reloads,
    state: () => ({ checks, paused, resumed, disconnected }),
    finish: async (value: boolean | 'disabled') => {
      signed = value
      finish!()
      await turn()
    },
    tabs: (error: string, phase = 'auth', id = 't1') => {
      tabs = [{ id, phase, error }] as SshTabView[]
      visit.terminalsChanged()
    },
  }
}

test('unknown refusals coalesce; known anonymous visitors ignore subsequent failure edges', async () => {
  const h = harness()
  h.tabs('auth_failed')
  assert.equal(h.state().checks, 0)
  h.tabs('ws_failed')
  h.tabs('ws_failed')
  void h.visit.verify() // simultaneous HTTP refusal joins the same identity request
  assert.equal(h.state().checks, 1)
  await h.finish(false)
  assert.equal(h.identity.state.kind, 'anonymous')
  h.tabs('ws_failed') // title, fit and other notifications cannot cause a new check
  assert.equal(h.state().checks, 1)
  h.tabs('', 'connecting')
  h.tabs('ws_failed')
  h.tabs('ws_failed', 'auth', 't2')
  await Promise.all([h.visit.verify(), h.visit.verify()])
  assert.equal(h.state().checks, 1, 'known anonymous visitors do not recheck on further refusals')
  h.visit.dispose()
})

test('disabled identity ignores refusals while explicit checks can still restore authentication', async () => {
  const h = harness()
  void h.identity.refresh()
  await h.finish('disabled')
  h.tabs('ws_failed')
  h.tabs('', 'retry_wait')
  await h.visit.verify()
  assert.equal(h.state().checks, 1)
  assert.equal(h.state().paused, 0)
  void h.identity.refresh()
  await h.finish(true)
  assert.equal(h.identity.state.kind, 'authenticated')
  h.tabs('', 'connecting')
  h.tabs('ws_failed')
  assert.equal(h.state().checks, 3, 'a restored identity is checked on a new refusal')
  await h.finish(true)
  h.visit.dispose()
})

test('expiry corrects the badge, pauses recovery and passive restoration reloads once', async () => {
  const h = harness()
  void h.identity.refresh()
  await h.finish(true)
  h.tabs('ws_failed')
  await h.finish(false)
  assert.equal(h.identity.state.kind, 'anonymous')
  assert.ok(h.state().paused > 0)
  assert.deepEqual(h.reloads, [])
  const { checks, paused } = h.state()
  h.tabs('', 'ready')
  h.tabs('', 'retry_wait')
  assert.equal(h.state().checks, checks, 'later retry edges do not repeat an already confirmed expiry check')
  assert.ok(h.state().paused > paused, 'later recovery attempts still pause after confirmed expiry')
  void h.identity.refresh()
  await h.finish(true)
  assert.equal(h.state().resumed, 1)
  assert.deepEqual(h.reloads, [false])
  h.visit.dispose()
})

test('explicit login resumes and reloads once; only confirmed logout clears credentials and data', async () => {
  const h = harness()
  void h.identity.refresh()
  await h.finish(true)
  h.tabs('', 'retry_wait')
  h.tabs('', 'retry_wait')
  assert.equal(h.state().checks, 2)
  await h.finish(false)
  await h.identity.login('admin', 'password')
  assert.equal(h.state().resumed, 1)
  assert.deepEqual(h.reloads, [false])
  await h.finish(true)
  await h.identity.logout()
  assert.equal(h.state().disconnected, 1)
  assert.deepEqual(h.reloads, [false, true])
  h.visit.dispose()
})

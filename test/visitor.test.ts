import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AuthState } from '../src/contract/access'
import type { SshTabView } from '../src/contract/terminal'
import { accessError, greeting, remaining } from '../src/art/access'
import { sshError, sshStatus, sshTone, terminalPalette } from '../src/art/terminal'
import { emptyPaneForm } from '../src/domain/terminal/form'
import { problem } from '../src/art/format'
import { remoteCue, roomRemote } from '../src/theatre/remote'

const visitor = (patch: Partial<AuthState> = {}): AuthState => ({
  kind: 'anonymous',
  username: '',
  idleExpiresMs: null,
  expiresMs: null,
  busy: false,
  checking: false,
  error: null,
  notice: '',
  ...patch,
})
const tab = (patch: Partial<SshTabView> = {}): SshTabView => ({
  id: 't1',
  nodeId: 'n',
  seq: 1,
  name: '',
  title: '',
  phase: 'auth',
  error: '',
  notice: '',
  endReason: '',
  sessionId: '',
  reattached: false,
  canResume: false,
  attempt: 0,
  form: emptyPaneForm(),
  loading: false,
  loadFailed: false,
  unread: false,
  working: false,
  ...patch,
})
test('the study totals belong to the node while cue identity belongs to the selected tab', () => {
  const ready = tab({ phase: 'ready', working: true })
  const auth = tab({ id: 't2' })
  const waiting = roomRemote([ready, auth], 't2')
  assert.deepEqual([waiting.tabs, waiting.live, waiting.working, waiting.cue], [2, 1, true, null])
  const a = roomRemote([ready, tab({ id: 't2', phase: 'ready' })], 't1')
  const b = roomRemote([ready, tab({ id: 't2', phase: 'ready' })], 't2')
  assert.notEqual(a.cue?.key, b.cue?.key)
  assert.equal(roomRemote([], null).working, false)
})

test('same-phase form validation changes the selected resident cue identity and line', () => {
  const disconnected = tab({ phase: 'disconnected' })
  const before = roomRemote([disconnected], disconnected.id).cue!
  const invalid = { ...disconnected, form: { ...disconnected.form, error: 'bad_totp_format' } }
  const after = roomRemote([invalid], invalid.id).cue!
  assert.notEqual(after.key, before.key)
  assert.notEqual(after.line, before.line)
  assert.equal(after.line, remoteCue(invalid).line)
})

test('the portrait closes its eyes exactly while a hidden password is being typed or checked', () => {
  assert.equal(greeting(visitor(), 'off')[0], 'open')
  assert.equal(greeting(visitor(), 'hidden')[0], 'closed')
  assert.equal(greeting(visitor(), 'shown')[0], 'open')
  assert.equal(greeting(visitor({ busy: true }), 'off')[0], 'closed')
  assert.equal(greeting(visitor({ kind: 'authenticated' }), 'hidden')[0], 'open')
})
test('access errors keep the status and retry hint, expiry stays coarse', () => {
  assert.equal(accessError({ code: 'teapot', status: 418, retryAfter: null }), '认证请求失败（HTTP 418）')
  assert.match(accessError({ code: 'auth_busy', status: 503, retryAfter: '1' }), /1 秒后重试/)
  assert.equal(accessError(null), '')
  assert.equal(remaining(90 * 60000, 0), '还剩 1 小时 30 分')
  assert.equal(remaining(50 * 3600000, 0), '还剩 2 天 2 小时')
  assert.equal(remaining(0, 5), '即将到期')
  assert.equal(problem({ status: 401, code: 'unauthorized' }), '登录后可查看历史记录')
})
test('status text, tone and the resident agree on every phase', () => {
  const phases = {
    auth: 'rest',
    connecting: 'busy',
    draining: 'busy',
    replaying: 'busy',
    ready: 'ready',
    retry_wait: 'busy',
    disconnected: 'error',
    failed: 'error',
    ended: 'rest',
  } as const
  for (const [phase, tone] of Object.entries(phases)) {
    const view = tab({ phase: phase as SshTabView['phase'] })
    assert.equal(sshTone(view.phase), tone)
    assert.ok(sshStatus(view))
    assert.ok(remoteCue(view).line)
  }
  assert.equal(remoteCue(tab({ phase: 'ended', endReason: 'shell_exit' })).pose, 'sleep')
  assert.equal(remoteCue(tab({ phase: 'ready' })).pose, 'work')
  const refused = tab({ form: { ...emptyPaneForm(), error: 'auth_failed' } })
  assert.match(remoteCue(refused).line, /码/)
  assert.match(sshStatus(tab({ phase: 'disconnected', error: 'login_required' })), /重新登录后会自动恢复/)
  assert.equal(sshError('something_new'), sshError('unknown'))
})
test('every look has a dark screen in both modes and a readable foreground', () => {
  const channel = (hex: string, i: number) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const light = (hex: string) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2)
  for (const look of ['ice', 'rose', 'white', 'classic'] as const)
    for (const dark of [false, true]) {
      const { background, black, selectionBackground, cursorAccent, ...inks } = terminalPalette(look, dark)
      for (const [name, ink] of Object.entries(inks))
        assert.ok((light(ink) + 0.05) / (light(background) + 0.05) >= 4.5, `${look} ${name}`)
    }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { apiRootOf } from '../src/config/apiRoot.ts'
import { syncPaneForm, emptyPaneForm } from '../src/domain/ssh/paneForm.ts'
import { classifyEnd, createRetryBudget } from '../src/domain/ssh/policy.ts'
import {
  buildOpen, buildSshUrl, decodeFrame, encodeClose, encodeCredit, encodeFrame, encodePing, encodeResize,
  parseOpenError, parseReady, ProtocolError,
} from '../src/services/ssh/protocol.ts'
import type { ConnectionEnd } from '../src/types/ssh.ts'
import { readyBody } from './support/fakes.ts'

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

test('frames match the documented byte vectors', () => {
  assert.equal(hex(encodeResize(120, 36)), '020200000000000000780024')
  assert.equal(hex(encodeCredit(65_536)), '020500000000000000010000')
  assert.equal(hex(encodePing()), '0206000000000000')
  assert.equal(hex(encodeClose(1)), '020300000000000001')
  assert.throws(() => encodeResize(0, 1), ProtocolError)
  assert.throws(() => encodeCredit(0), ProtocolError)
})

test('decoder rejects bad headers, lengths and critical TLVs; skips ignorable types', () => {
  assert.throws(() => decodeFrame(new Uint8Array(7)), ProtocolError)
  const bad = encodePing()
  bad[0] = 1
  assert.throws(() => decodeFrame(bad), ProtocolError)
  assert.throws(() => decodeFrame(encodeFrame(2, new Uint8Array(3))), ProtocolError)
  assert.throws(() => decodeFrame(new Uint8Array([2, 6, 0, 0, 0, 0, 0, 4, 0x80, 1, 0, 0])), /critical/)
  assert.equal(decodeFrame(new Uint8Array([2, 6, 0, 0, 0, 0, 0, 4, 0, 1, 0, 0])).type, 6)
  assert.equal(decodeFrame(encodeFrame(0x81)).ignorable, true)
})

test('Ready keeps uint64 precision and rejects offset overflow', () => {
  const info = parseReady(readyBody({ offset: 9_007_199_254_740_993n, size: 2n, reattached: true }))
  assert.equal(info.replayOffset, 9_007_199_254_740_993n)
  assert.throws(() => parseReady(readyBody({ offset: 0xffff_ffff_ffff_ffffn, size: 1n })), ProtocolError)
})

test('Open messages follow the field rules', () => {
  const base = { cols: 80, rows: 24 }
  const fresh = JSON.parse(buildOpen({ ...base, mode: 'new', totp: '012345' }))
  assert.deepEqual([fresh.version, fresh.caps, fresh.mode, fresh.totp], [2, 3, 'new', '012345'])
  assert.equal('output_offset' in fresh, false)
  const token = buildOpen({ ...base, mode: 'token', sessionId: 'a'.repeat(32), resumeToken: 'b'.repeat(64), outputOffset: 18_446_744_073_709_551_615n })
  assert.match(token, /"output_offset":18446744073709551615}$/)
  assert.doesNotMatch(token, /totp/)
  const totp = buildOpen({ ...base, mode: 'totp', sessionId: 'a'.repeat(32), totp: '1', outputOffset: 5n })
  assert.doesNotMatch(totp, /resume_token/)
  assert.throws(() => buildOpen({ ...base, mode: 'new', totp: '验'.repeat(6) }), ProtocolError)
  assert.equal(parseOpenError('{"error":"locked"}'), 'locked')
  assert.equal(parseOpenError('nope'), 'unknown')
})

test('node id is encoded exactly once', () => {
  assert.equal(buildSshUrl('a/b', 'https://x.test/p/'), 'wss://x.test/api/v1/nodes/a%2Fb/ssh')
  assert.equal(buildSshUrl('a%2Fb+', 'http://x.test/'), 'ws://x.test/api/v1/nodes/a%252Fb%2B/ssh')
  // A sub-path deployment moves auth and SSH together with the node API.
  assert.equal(apiRootOf('/bling/api/v1/nodes'), '/bling/api/v1/')
  assert.equal(apiRootOf('/custom'), '/api/v1/')
  assert.equal(buildSshUrl('n', 'http://x.test/', apiRootOf('/bling/api/v1/nodes')), 'ws://x.test/bling/api/v1/nodes/n/ssh')
})

test('end-of-connection policy', () => {
  const end = (patch: Partial<ConnectionEnd>): ConnectionEnd =>
    ({ kind: 'transport', appReason: null, openError: null, wasReady: true, code: 1006, ...patch })
  const held = { mode: 'token' as const, hasToken: true, hasSession: true }
  assert.deepEqual(classifyEnd(end({}), held), { action: 'retry' })
  assert.deepEqual(classifyEnd(end({ kind: 'open_error', openError: 'unavailable' }), held), { action: 'retry' })
  assert.deepEqual(classifyEnd(end({ kind: 'open_error', openError: 'auth_failed' }), held), { action: 'auth', error: 'token_invalid', dropToken: true })
  assert.deepEqual(classifyEnd(end({ kind: 'app_close', appReason: 3 }), held), { action: 'end', reason: 'shell_exit' })
  assert.deepEqual(classifyEnd(end({ kind: 'app_close', appReason: 0 }), held), { action: 'retry' })
  assert.equal(classifyEnd(end({ code: 1008 }), held).action, 'fail')
  // A TOTP attempt that never became ready is never replayed automatically.
  assert.equal(classifyEnd(end({ wasReady: false }), { ...held, mode: 'totp' }).action, 'auth')
  // A failed "new" must not end or hijack the previous session.
  assert.equal(classifyEnd(end({ wasReady: false }), { ...held, mode: 'new' }).action, 'fail')
})

test('retry budget is bounded by attempts and a rolling window', () => {
  let now = 0
  const budget = createRetryBudget(() => now)
  const delays = Array.from({ length: 9 }, () => budget.nextDelay())
  assert.deepEqual(delays, [500, 1000, 2000, 4000, 8000, 8000, 8000, 8000, null])
  for (let i = 0; i < 8; i++) budget.record()
  assert.equal(budget.canAttempt(), false)
  now = 120_001
  assert.equal(budget.canAttempt(), true)
})

test('verification form stays locked while connecting and scopes errors to its submission', () => {
  let form = syncPaneForm(emptyPaneForm(), { phase: 'disconnected', error: 'rate_limited' })
  form = { ...form, authMode: 'attach', pending: true }
  form = syncPaneForm(form, { phase: 'draining', error: '' })
  form = syncPaneForm(form, { phase: 'connecting', error: '' })
  assert.deepEqual([form.pending, form.authMode, form.error], [true, 'attach', ''])
  form = syncPaneForm(form, { phase: 'failed', error: 'unavailable' })
  assert.deepEqual([form.pending, form.authMode, form.error], [false, 'attach', 'unavailable'])
  form = syncPaneForm(form, { phase: 'ready', error: '' })
  assert.deepEqual([form.authMode, form.error], ['', ''])
})

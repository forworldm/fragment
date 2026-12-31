import assert from 'node:assert/strict'
import test from 'node:test'
import { createSshSession } from '../src/state/terminal/session'
import { createConnection } from '../src/io/terminal/connection'
import { encodeFrame } from '../src/io/terminal/protocol'
import { fakeClock, FakeSocket, fakeTerminal, readyBody } from './support/fakes'

const tick = () => new Promise((resolve) => setImmediate(resolve))
const text = (s: string) => encodeFrame(1, new TextEncoder().encode(s))

function harness() {
  const clock = fakeClock()
  const terminal = fakeTerminal()
  const sockets: FakeSocket[] = []
  const session = createSshSession({
    url: 'ws://x',
    terminal,
    timers: clock.timers,
    connect: (options) =>
      createConnection({
        ...options,
        socketFactory: () => {
          const s = new FakeSocket()
          sockets.push(s)
          return s
        },
      }),
  })
  const last = () => sockets.at(-1)!
  const openOf = (socket = last()) => JSON.parse(socket.sent[0] as string)
  async function connect() {
    await session.connectNew('000111')
    last().open()
    last().receive(encodeFrame(4, readyBody()))
  }
  return { clock, terminal, sockets, session, last, openOf, connect }
}

test('drop reconnects with the token and consumed cursor; input stays locked until replay is rendered', async () => {
  const h = harness()
  await h.connect()
  h.last().receive(text('hello'))
  h.last().drop()
  assert.equal(h.session.snapshot().phase, 'retry_wait')
  assert.equal(h.terminal.inputEnabled, false)
  h.clock.advance(500)
  await tick()
  h.last().open()
  assert.deepEqual(
    [h.openOf().mode, h.openOf().resume_token, h.openOf().output_offset, h.openOf().totp],
    ['attach', 'b'.repeat(64), 5, undefined],
  )

  h.terminal.manual = true
  h.last().receive(encodeFrame(4, readyBody({ reattached: true, offset: 5n, size: 3n })))
  h.last().receive(text('abc'))
  assert.equal(h.session.snapshot().phase, 'replaying')
  h.session.sendInput(new Uint8Array([1]))
  assert.equal(h.last().frames(1).length, 0, 'no input during replay')
  h.terminal.drain()
  assert.equal(h.session.snapshot().phase, 'ready')
  assert.equal(h.terminal.views, 1, 'the screen is kept on resume')
  h.session.sendInput(new Uint8Array([1]))
  assert.equal(h.last().frames(1).length, 1)
})

test('rejected token asks for TOTP; TOTP attach keeps the screen and rotates the token', async () => {
  const h = harness()
  await h.connect()
  h.last().receive(text('keep me'))
  h.last().drop()
  h.clock.advance(500)
  await tick()
  h.last().open()
  h.last().receive('{"error":"auth_failed"}')
  assert.deepEqual(
    [h.session.snapshot().phase, h.session.snapshot().error, h.session.snapshot().canResume],
    ['auth', 'token_invalid', false],
  )
  const count = h.sockets.length
  h.clock.advance(60_000)
  assert.equal(h.sockets.length, count, 'no automatic retry without a token')

  await h.session.attachWithTotp('222333')
  h.last().open()
  assert.deepEqual(
    [h.openOf().mode, h.openOf().totp, h.openOf().resume_token, h.openOf().output_offset],
    ['attach', '222333', undefined, 7],
  )
  h.last().receive(encodeFrame(4, readyBody({ reattached: true, offset: 7n, token: 'c'.repeat(64) })))
  assert.equal(h.terminal.output, 'keep me')
  h.last().drop()
  h.clock.advance(500)
  await tick()
  h.last().open()
  assert.equal(h.openOf().resume_token, 'c'.repeat(64))
})

test('a truncated replay rebuilds the view; a failed new terminal keeps the old session', async () => {
  const h = harness()
  await h.connect()
  h.last().receive(text('old'))
  await h.session.retry()
  h.last().open()
  h.last().receive(encodeFrame(4, readyBody({ reattached: true, offset: 100n })))
  assert.equal(h.session.snapshot().notice, 'truncated')
  await h.session.connectNew('999999')
  h.last().open()
  h.last().receive('{"error":"auth_failed"}')
  assert.deepEqual([h.session.snapshot().phase, h.session.snapshot().canResume], ['failed', true])
})

test('terminate sends user_terminate only on request; disconnect never does', async () => {
  const h = harness()
  await h.connect()
  h.session.disconnect()
  assert.equal(h.last().frames(3).length, 0)
  assert.equal(h.session.snapshot().canResume, true)
  await h.session.retry()
  h.last().open()
  h.last().receive(encodeFrame(4, readyBody({ reattached: true })))
  assert.equal(h.session.terminate(), true)
  assert.equal(h.last().frames(3)[0]![8], 1)
  assert.deepEqual([h.session.snapshot().phase, h.session.snapshot().sessionId], ['ended', ''])
})

test('connection answers PING, returns credit, times out silent peers and reports protocol errors', async () => {
  const h = harness()
  await h.connect()
  h.last().receive(encodeFrame(6))
  assert.equal(h.last().frames(7).length, 1)
  h.last().receive(text('x'))
  h.clock.advance(50)
  assert.equal(new DataView(h.last().frames(5)[0]!.buffer).getUint32(8), 1)
  h.clock.advance(61_000) // heartbeat timeout, then the scheduled token attach fires
  await tick()
  assert.equal(h.sockets.length, 2)
  h.last().open()
  h.last().receive(encodeFrame(4, readyBody({ reattached: true, offset: 1n })))
  h.last().receive(encodeFrame(0x20))
  assert.equal(h.last().frames(3)[0]![8], 4)
  assert.equal(h.session.snapshot().error, 'protocol_error')
})

test('after a new sign-in, an exhausted recovery resumes despite the rolling limit', async () => {
  const h = harness()
  await h.connect()
  h.last().drop()
  for (let i = 0; i < 12 && h.session.snapshot().phase === 'retry_wait'; i++) {
    h.clock.advance(8_000)
    await tick()
    h.last().drop() // handshake rejected, as with an expired cookie
  }
  assert.equal(h.session.snapshot().error, 'retry_exhausted')
  const before = h.sockets.length
  h.session.resume()
  await tick()
  assert.equal(h.sockets.length, before + 1)
  h.last().open()
  assert.equal(h.openOf().resume_token, 'b'.repeat(64))
})

test('expired website identity pauses automatic retries and resumes with the existing token and cursor', async (t) => {
  const h = harness()
  t.after(() => h.session.dispose())
  await h.connect()
  h.last().receive(text('keep-me'))
  h.last().drop()
  h.session.pause()
  assert.deepEqual(
    [h.session.snapshot().phase, h.session.snapshot().error, h.session.snapshot().canResume],
    ['disconnected', 'login_required', true],
  )
  assert.equal(h.clock.pending(), 0, 'pausing cancels retry and connection timers')
  h.clock.advance(120_000)
  h.session.wake()
  await tick()
  assert.equal(h.sockets.length, 1, 'online events do not restart paused recovery')
  assert.equal(h.last().frames(3).length, 0, 'pausing does not terminate the remote session')
  h.session.resume()
  await tick()
  assert.equal(h.sockets.length, 2)
  h.last().open()
  assert.deepEqual(
    [h.openOf().mode, h.openOf().resume_token, h.openOf().output_offset, h.openOf().totp],
    ['attach', 'b'.repeat(64), 7, undefined],
  )
  h.last().receive(encodeFrame(4, readyBody({ reattached: true, offset: 7n })))
  assert.equal(h.session.snapshot().phase, 'ready')
  assert.equal(h.terminal.output, 'keep-me')
  assert.equal(h.terminal.views, 1, 're-authentication preserves the screen')
})

test('passive expiry cannot stop a live session or resume a manually disconnected one', async (t) => {
  const h = harness()
  t.after(() => h.session.dispose())
  await h.connect()
  h.session.pause()
  assert.equal(h.session.snapshot().phase, 'ready')
  h.session.disconnect()
  h.session.pause()
  h.session.resume()
  await tick()
  assert.deepEqual([h.session.snapshot().phase, h.session.snapshot().error], ['disconnected', ''])
  assert.equal(h.sockets.length, 1)
})

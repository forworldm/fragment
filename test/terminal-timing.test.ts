import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnection, type ConnectionOptions } from '../src/io/terminal/connection'
import { encodeCredit, encodeFrame } from '../src/io/terminal/protocol'
import type { ConnectionEnd } from '../src/contract/terminal'
import { fakeClock, FakeSocket, readyBody } from './support/fakes'

function setup(overrides: Partial<ConnectionOptions> = {}) {
  const clock = fakeClock()
  const socket = new FakeSocket()
  const ends: ConnectionEnd[] = []
  const consumes: (() => void)[] = []
  let interactive = 0
  const link = createConnection({
    url: 'ws://test',
    openText: '{"version":2}',
    initialWindow: 16,
    timers: clock.timers,
    socketFactory: () => socket,
    handlers: {
      onReady() {},
      onData: (_b, done) => {
        consumes.push(done)
      },
      onInteractive: () => {
        interactive++
      },
      onEnd: (e) => {
        ends.push(e)
      },
    },
    ...overrides,
  })
  link.start()
  const ready = (size = 0n) => {
    socket.open()
    socket.receive(encodeFrame(4, readyBody({ size })))
  }
  return { link, clock, socket, ends, consumes, ready, interactive: () => interactive }
}
const data = (length: number) => encodeFrame(1, new Uint8Array(length))

test('one Open only; pre-READY data fails without a protocol CLOSE', () => {
  const h = setup()
  h.socket.open()
  assert.deepEqual(h.socket.sent, ['{"version":2}'])
  assert.equal(h.link.sendInput(Uint8Array.of(1)), 'locked')
  assert.equal(h.link.resize(80, 24), false)
  h.socket.receive(data(1))
  assert.deepEqual(
    h.ends.map((e) => [e.kind, e.wasReady]),
    [['protocol', false]],
  )
  assert.equal(h.socket.frames(3).length, 0)
})

test('streaming replay returns consumed credit before replay completes; duplicate callbacks are inert', () => {
  const h = setup()
  h.ready(24n)
  h.socket.receive(data(16))
  assert.equal(h.link.sendInput(Uint8Array.of(1)), 'locked')
  h.socket.receive(encodeFrame(6))
  assert.equal(h.socket.frames(7).length, 1)
  h.consumes[0]!()
  h.consumes[0]!()
  assert.equal(h.socket.frames(5).length, 1)
  assert.equal(h.interactive(), 0)
  h.socket.receive(data(8))
  h.consumes[1]!()
  assert.equal(h.interactive(), 1)
  h.link.stop()
  assert.equal(h.clock.pending(), 0)
})

test('credit is batched, and receive-window violations send CLOSE(4)', () => {
  const h = setup()
  h.ready()
  h.socket.receive(data(2))
  h.consumes[0]!()
  assert.equal(h.socket.frames(5).length, 0)
  h.clock.advance(50)
  assert.equal(new DataView(h.socket.frames(5)[0]!.buffer).getUint32(8), 2)
  h.socket.receive(data(17))
  assert.equal(h.ends[0]?.kind, 'protocol')
  assert.equal(h.socket.frames(3)[0]?.[8], 4)
})

test('backpressure preserves input, empty input cannot block the queue, failed send closes once', () => {
  const h = setup()
  h.ready()
  h.link.sendInput(new Uint8Array())
  h.socket.bufferedAmount = 1 << 20
  h.link.sendInput(Uint8Array.of(1, 2, 3))
  assert.equal(h.socket.frames(1).length, 0)
  h.socket.bufferedAmount = 0
  h.clock.advance(50)
  assert.deepEqual([...h.socket.frames(1)[0]!.subarray(8)], [1, 2, 3])
  h.socket.send = () => {
    throw new Error('offline')
  }
  h.link.sendInput(Uint8Array.of(4))
  h.socket.drop()
  assert.deepEqual(
    h.ends.map((e) => e.kind),
    ['transport'],
  )
  assert.equal(h.clock.pending(), 0)
})

test('invalid CREDIT cannot overflow the peer window', () => {
  for (const credit of [0, 16_777_216]) {
    const h = setup()
    h.ready()
    h.socket.receive(credit === 0 ? encodeFrame(5, new Uint8Array(4)) : encodeCredit(credit))
    assert.equal(h.ends[0]?.kind, 'protocol')
  }
})

test('sleep grants queued PONG a grace period; ignorable frames do not prove liveness', () => {
  for (const responds of [true, false]) {
    const h = setup()
    h.ready()
    h.clock.advance(15_000)
    h.clock.jump(120_000)
    h.clock.advance(0)
    assert.equal(h.ends.length, 0)
    h.socket.receive(encodeFrame(responds ? 7 : 0x81))
    h.clock.advance(1_000)
    assert.equal(h.ends.length, responds ? 0 : 1)
    h.link.stop()
  }
})

test('application CLOSE wins over socket close; stop revokes late writes and timers', () => {
  const h = setup()
  h.ready(4n)
  h.socket.receive(data(4))
  h.socket.receive(encodeFrame(3, Uint8Array.of(3)))
  h.socket.drop()
  const before = h.socket.sent.length
  h.consumes[0]!()
  h.clock.advance(100_000)
  assert.equal(h.socket.sent.length, before)
  assert.equal(h.interactive(), 0)
  assert.deepEqual(
    h.ends.map((e) => [e.kind, e.appReason]),
    [['app_close', 3]],
  )
})

test('local adapter errors never send CLOSE(protocol_error)', (t) => {
  t.mock.method(console, 'error', () => {})
  const ends: ConnectionEnd[] = []
  const h = setup({
    handlers: {
      onReady() {},
      onData() {
        throw new Error('write failed')
      },
      onInteractive() {},
      onEnd: (e) => {
        ends.push(e)
      },
    },
  })
  h.ready()
  h.socket.receive(data(1))
  assert.equal(ends[0]?.kind, 'local')
  assert.equal(h.socket.frames(3).length, 0)
})

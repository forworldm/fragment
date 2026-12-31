import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnection } from '../src/io/terminal/connection'
import { encodeCredit, encodeFrame } from '../src/io/terminal/protocol'
import type { ConnectionEnd } from '../src/contract/terminal'
import { fakeClock, FakeSocket, readyBody } from './support/fakes'

function open(handlers: { onEnd?: (r: ConnectionEnd) => void } = {}) {
  const socket = new FakeSocket()
  const clock = fakeClock()
  const connection = createConnection({
    url: 'ws://x',
    openText: '{}',
    timers: clock.timers,
    socketFactory: () => socket,
    handlers: { onReady() {}, onData: (_b, done) => done(), onInteractive() {}, onEnd: () => {}, ...handlers },
  })
  connection.start()
  socket.open()
  return { socket, clock, connection }
}

test('input respects the peer window and resumes on CREDIT', () => {
  const { socket, connection } = open()
  assert.equal(connection.sendInput(new Uint8Array(1)), 'locked')
  socket.receive(encodeFrame(4, readyBody({ window: 70_000 })))
  assert.equal(connection.sendInput(new Uint8Array(100_000)), 'accepted')
  const sizes = () => socket.frames(1).map((f) => f.byteLength - 8)
  assert.deepEqual(sizes(), [65_536, 4_464])
  socket.receive(encodeCredit(65_536))
  assert.deepEqual(sizes(), [65_536, 4_464, 30_000])
  assert.equal(connection.sendInput(new Uint8Array((1 << 20) + 1)), 'overflow')
})

test('connect and ready timeouts end the connection exactly once', () => {
  const ends: string[] = []
  const { clock, socket } = open({ onEnd: (r) => ends.push(r.kind) })
  clock.advance(15_000)
  socket.drop()
  assert.deepEqual(ends, ['timeout'])
})

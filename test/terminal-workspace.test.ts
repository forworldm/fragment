import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createSshSession } from '../src/state/terminal/session'
import { createSshWorkspace } from '../src/state/terminal/workspace'
import { HINT_STORAGE_KEY } from '../src/contract/hints'
import { createConnection } from '../src/io/terminal/connection'
import { createHintStore } from '../src/platform/hints'
import { encodeFrame } from '../src/io/terminal/protocol'
import { FakeSocket, fakeClock, fakeTerminal, memoryStorage, readyBody } from './support/fakes'

function harness(storage = memoryStorage()) {
  const clock = fakeClock()
  const sockets: FakeSocket[] = []
  const terminals: ReturnType<typeof fakeTerminal>[] = []
  const hints = createHintStore({ apiBase: 'http://x/api/v1/', getStorage: () => storage })
  const workspace = createSshWorkspace<null>({
    hints,
    timers: clock.timers,
    createTerminal: (events) => {
      const t = fakeTerminal(events)
      terminals.push(t)
      return t
    },
    createSession: ({ nodeId, ...options }) =>
      createSshSession({
        ...options,
        url: nodeId,
        timers: clock.timers,
        connect: (c) =>
          createConnection({
            ...c,
            socketFactory: () => {
              const s = new FakeSocket()
              sockets.push(s)
              return s
            },
          }),
      }),
  })
  const ready = (id: string, sessionId: string) => {
    workspace.submit(id, '123456')
    sockets.at(-1)!.open()
    sockets.at(-1)!.receive(encodeFrame(4, readyBody({ sessionId })))
  }
  return { storage, sockets, terminals, workspace, ready, clock }
}

test('real output drives tab activity and unread, with cleanup on reading, replacement and close', (t) => {
  const h = harness()
  t.after(() => h.workspace.dispose())
  const first = h.workspace.open('n')!
  h.ready(first, 'a'.repeat(32))
  const socket = h.sockets[0]
  const output = () => socket.receive(encodeFrame(1, new TextEncoder().encode('real output')))
  assert.equal(h.workspace.tabs()[0].working, false, 'ready alone is not output')
  h.workspace.setReading(first, true)
  output()
  assert.deepEqual([h.workspace.tabs()[0].working, h.workspace.tabs()[0].unread], [true, false])
  h.workspace.open('n', { newTab: true })
  h.workspace.setReading(first, false)
  output()
  assert.equal(h.workspace.tabs()[0].unread, true)
  h.clock.advance(1000)
  output()
  h.clock.advance(1000)
  assert.equal(h.workspace.tabs()[0].working, true, 'activity is extended by fresh output')
  h.clock.advance(500)
  assert.deepEqual([h.workspace.tabs()[0].working, h.workspace.tabs()[0].unread], [false, true])
  h.workspace.setReading(first, true)
  assert.equal(h.workspace.tabs()[0].unread, false)
  output()
  h.workspace.showForm(first, 'new')
  h.ready(first, 'c'.repeat(32))
  assert.equal(h.workspace.tabs()[0].working, false, 'a replacement view starts clean')
  h.sockets.at(-1)!.receive(encodeFrame(1, new TextEncoder().encode('new output')))
  assert.equal(h.workspace.tabs()[0].working, true)
  let changes = 0
  const stop = h.workspace.subscribe(() => changes++)
  h.workspace.close(first)
  const closed = changes
  output() // late output from a closed, replaced connection
  h.clock.advance(2000)
  assert.equal(changes, closed)
  assert.ok(h.workspace.tabs().every((tab) => !tab.unread && !tab.working))
  stop()
})

for (const phase of ['disconnected', 'ended', 'failed', 'retry_wait'] as const)
  test(`entering ${phase} immediately stops activity while retaining unread output`, (t) => {
    const h = harness()
    t.after(() => h.workspace.dispose())
    const id = h.workspace.open('n')!
    h.ready(id, 'a'.repeat(32))
    const socket = h.sockets[0]
    socket.receive(encodeFrame(1, new TextEncoder().encode('unread output')))
    assert.deepEqual([h.workspace.tabs()[0].working, h.workspace.tabs()[0].unread], [true, true])
    if (phase === 'disconnected') h.workspace.disconnect(id)
    else if (phase === 'ended') socket.receive(encodeFrame(3, new Uint8Array([3])))
    else if (phase === 'failed') socket.receive(new Uint8Array([1]))
    else socket.drop()
    const tab = h.workspace.tabs()[0]
    assert.equal(tab.phase, phase)
    assert.deepEqual([tab.working, tab.unread], [false, true])
    if (phase !== 'retry_wait') {
      let changes = 0
      const stop = h.workspace.subscribe(() => changes++)
      h.clock.advance(2000)
      assert.equal(changes, 0, 'the old activity timeout was cancelled')
      stop()
    }
  })

test('unseen replay output remains unread and active until the transport stops', async (t) => {
  const h = harness()
  t.after(() => h.workspace.dispose())
  const id = h.workspace.open('n')!
  h.ready(id, 'a'.repeat(32))
  h.sockets[0].receive(encodeFrame(1, new TextEncoder().encode('abc')))
  h.workspace.disconnect(id)
  h.workspace.setReading(id, true)
  h.workspace.setReading(id, false)
  h.workspace.retry(id)
  await turn()
  const socket = h.sockets.at(-1)!
  const terminal = h.terminals[0]
  terminal.manual = true
  socket.open()
  socket.receive(encodeFrame(4, readyBody({ reattached: true, offset: 3n, size: 3n })))
  socket.receive(encodeFrame(1, new TextEncoder().encode('def')))
  const replay = h.workspace.tabs()[0]
  assert.equal(replay.phase, 'replaying')
  assert.deepEqual([replay.working, replay.unread], [true, true])
  h.workspace.disconnect(id)
  terminal.drain()
  assert.deepEqual([h.workspace.tabs()[0].working, h.workspace.tabs()[0].unread], [false, true])
})

test('auxiliary input goes through session readiness and never buffers disconnected keys', (t) => {
  const h = harness()
  t.after(() => h.workspace.dispose())
  const id = h.workspace.open('n')!
  h.workspace.send(id, '\x03')
  assert.equal(h.sockets.length, 0)
  h.ready(id, 'a'.repeat(32))
  h.workspace.send(id, '\x1b[A')
  assert.deepEqual([...h.sockets[0].frames(1)[0].subarray(8)], [27, 91, 65])
  h.workspace.disconnect(id)
  h.workspace.send(id, '\x04')
  assert.equal(h.sockets[0].frames(1).length, 1)
})

test('tabs are per node, capped at eight, and closing keeps the remote session', () => {
  const h = harness()
  const first = h.workspace.open('n1')!
  assert.equal(h.workspace.open('n1'), first)
  for (let i = 0; i < 7; i++) assert.ok(h.workspace.open('n1', { newTab: true }))
  assert.equal(h.workspace.open('n2'), null)
  h.workspace.close(first)
  assert.equal(h.workspace.tabs('n1').length, 7)
})

test('only safe recovery fields persist; names and close time survive a reload', () => {
  const h = harness()
  const id = h.workspace.open('n1')!
  h.ready(id, 'd'.repeat(32))
  h.workspace.rename(id, '  部署\u202e  ')
  h.terminals[0]!.events!.onTitle('secret-title\u0007')
  assert.equal(h.workspace.tabs('n1')[0]!.title, 'secret-title')
  assert.equal(h.workspace.hasActive(), true)
  h.workspace.close(id)
  assert.equal(h.sockets[0]!.frames(3).length, 0, 'no user_terminate on close')

  const stored = h.storage.data.get(HINT_STORAGE_KEY)!
  assert.doesNotMatch(stored, /123456|b{64}|secret-title|token|totp/i)
  const next = harness(h.storage)
  const [hint] = next.workspace.hints('n1')
  assert.deepEqual([hint!.name, Boolean(hint!.closedAt)], ['部署', true])
  const restored = next.workspace.restore('d'.repeat(32))!
  assert.equal(next.workspace.tabs('n1')[0]!.name, '部署')
  next.workspace.submit(restored, '654321')
  return Promise.resolve()
    .then(() => new Promise((r) => setImmediate(r)))
    .then(() => {
      next.sockets[0]!.open()
      const open = JSON.parse(next.sockets[0]!.sent[0] as string)
      assert.deepEqual([open.mode, open.session_id, open.totp], ['attach', 'd'.repeat(32), '654321'])
    })
})

test('confirmed end removes the record; bad codes never open a connection', () => {
  const h = harness()
  const id = h.workspace.open('n1')!
  h.workspace.submit(id, '')
  assert.equal(h.workspace.tabs('n1')[0]!.form.error, 'bad_totp_format')
  assert.equal(h.sockets.length, 0)
  h.ready(id, 'e'.repeat(32))
  h.sockets[0]!.receive(encodeFrame(3, new Uint8Array([3])))
  assert.equal(h.workspace.tabs('n1')[0]!.phase, 'ended')
  assert.equal(h.workspace.hints().length, 0)
  assert.equal(h.storage.data.get(HINT_STORAGE_KEY), '[]')
})

test('sign-out drops tokens but leaves recovery by TOTP', () => {
  const h = harness()
  const id = h.workspace.open('n1')!
  h.ready(id, 'f'.repeat(32))
  h.workspace.disconnectAll({ clearToken: true, reason: 'signed_out' })
  const tab = h.workspace.tabs('n1')[0]!
  assert.deepEqual(
    [tab.phase, tab.error, tab.canResume, tab.sessionId],
    ['disconnected', 'signed_out', false, 'f'.repeat(32)],
  )
})

test('unavailable storage falls back to memory', () => {
  const store = createHintStore({
    apiBase: 'a',
    getStorage: () => {
      throw new Error('denied')
    },
  })
  store.save({ nodeId: 'n', sessionId: '1'.repeat(32) })
  assert.equal(store.list('n').length, 1)
  store.remove('1'.repeat(32))
  assert.equal(store.list().length, 0)
})

test('presentation receives only a terminal surface; closing a tab removes it', (t) => {
  const h = harness()
  t.after(() => h.workspace.dispose())
  const id = h.workspace.open('n1')!
  let focused = 0
  h.terminals[0]!.focus = () => {
    focused++
  }
  const surface = h.workspace.surface(id)!
  assert.deepEqual(Object.keys(surface).sort(), ['element', 'focus'])
  assert.equal(surface.element, h.terminals[0]!.element)
  surface.focus()
  assert.equal(focused, 1)
  assert.equal('terminal' in h.workspace, false, 'the full adapter stays private')
  h.workspace.close(id)
  assert.equal(h.workspace.surface(id), null)
})

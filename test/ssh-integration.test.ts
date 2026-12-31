/** Real sockets: the client stack against the mock server, including drop/resume and replay. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createSshSession } from '../src/controllers/sshSession.ts'
import { createConnection, type SocketLike } from '../src/services/ssh/connection.ts'
import { buildSshUrl } from '../src/services/ssh/protocol.ts'
import { createMockBling } from './mock/blingServer.ts'
import { fakeTerminal } from './support/fakes.ts'
import { encodeFrame } from '../src/services/ssh/protocol.ts'

async function until(check: () => boolean) {
  for (let i = 0; i < 300 && !check(); i++) await new Promise(r => setTimeout(r, 10))
  assert.ok(check(), 'condition not reached')
}

test('mock rejects malformed Open and CREDIT without crashing subsequent connections', { timeout: 5_000 }, async () => {
  const mock = await createMockBling({ authMode: 'none' })
  const sockets: WebSocket[] = []
  async function socket() {
    const ws = new WebSocket(buildSshUrl('node-01', mock.url))
    sockets.push(ws)
    await once(ws, 'open')
    return ws
  }
  try {
    const bad = await socket()
    const rejected = once(bad, 'message')
    bad.send('{broken')
    assert.deepEqual(JSON.parse(String((await rejected)[0])), { error: 'invalid_request' })
    const good = await socket()
    const ready = once(good, 'message')
    good.send(JSON.stringify({ version: 2, mode: 'new', totp: mock.issueCode(), cols: 80, rows: 24 }))
    assert.equal((await ready)[0][1], 4)
    const closed = once(good, 'close')
    good.send(encodeFrame(5))
    await closed
    const healthy = await fetch(mock.url + '/api/v1/nodes/stats')
    assert.equal(healthy.status, 200)
  }
  finally { sockets.forEach(ws => ws.terminate()); await mock.close() }
})

test('new -> type -> drop -> token resume -> replay beyond the window -> exit', async () => {
  const mock = await createMockBling({ authMode: 'none' })
  const terminal = fakeTerminal()
  const session = createSshSession({
    url: buildSshUrl('a/b', mock.url),
    terminal,
    connect: options => createConnection({ ...options, socketFactory: url => new WebSocket(url) as unknown as SocketLike }),
  })
  const type = (s: string) => session.sendInput(new TextEncoder().encode(s))
  try {
    await session.connectNew(mock.issueCode())
    await until(() => session.snapshot().phase === 'ready')
    assert.equal(mock.opens[0]!.nodeId, 'a/b')
    type('echo hello-bling\r')
    await until(() => terminal.output.includes('\r\nhello-bling\r\n'))
    type('seq 60000\r') // ~400 KiB: needs CREDIT to flow past the 256 KiB window
    await until(() => terminal.output.includes('60000\r\n$ '))
    mock.drop()
    await until(() => session.snapshot().phase === 'ready' && session.snapshot().reattached)
    type('echo again\r')
    await until(() => terminal.output.includes('\r\nagain\r\n'))
    assert.equal(terminal.output.split('hello-bling\r\n').length, 3, 'no duplicated replay')
    type('exit\r')
    await until(() => session.snapshot().phase === 'ended')
    assert.equal(session.snapshot().endReason, 'shell_exit')
  }
  finally {
    session.dispose()
    await mock.close()
  }
})

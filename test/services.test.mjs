import assert from 'node:assert/strict'
import test from 'node:test'

import { BlingApiError } from '../src/services/errors.ts'
import { createHistoryClient } from '../src/services/historyApi.ts'
import { fetchBlingJson, normalizeApiBase } from '../src/services/http.ts'
import { createQueue } from '../src/services/queue.ts'
import { createNodeStream, toWsUrl } from '../src/services/stream.ts'

const jsonRes = (body, status = 200, ct = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': ct } })

test('normalizeApiBase and fetchBlingJson classify transport failures structurally', async () => {
  assert.equal(normalizeApiBase('  /api/v1/nodes/// '), '/api/v1/nodes')
  assert.equal(normalizeApiBase('   '), '/api/v1/nodes')

  await assert.rejects(
    () => fetchBlingJson('/x', {}, async () => { throw new TypeError('offline') }),
    err => err instanceof BlingApiError && err.code === 'network_error' && err.isBlingApiError === true,
  )
  await assert.rejects(
    () => fetchBlingJson('/x', {}, async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })),
    err => err instanceof BlingApiError && err.code === 'not_json',
  )
  await assert.rejects(
    () => fetchBlingJson('/x', {}, async () => new Response('{bad', { status: 200, headers: { 'content-type': 'application/json' } })),
    err => err instanceof BlingApiError && err.code === 'bad_json',
  )
})

test('createHistoryClient sends exact Bling spec parameters and omits resolution_s on traffic/availability', async () => {
  const seen = []
  const client = createHistoryClient(
    () => '/api/v1/nodes',
    {
      queue: createQueue(4),
      fetchImpl: async (url) => {
        seen.push(String(url))
        return jsonRes({ data: { node_key: 'a/b', points: [] }, meta: { from_ms: 0, to_ms: 60000, generated_at_ms: 60000 } })
      },
    },
  )

  await client.resources('a/b', 0, 60000, 60)
  await client.load('a/b', 0, 60000, 60, 300000)
  await client.probe('a%2Fb', 'Cloudflare / SG', 0, 60000, 60)
  await client.traffic('a/b', 0, 180000)
  await client.dailyTraffic('a/b', 0, 86400000)
  await client.availability('a/b', 0, 86400000)

  assert.deepEqual(seen, [
    '/api/v1/nodes/a%2Fb/history/resources?from_ms=0&to_ms=60000&resolution_s=60',
    '/api/v1/nodes/a%2Fb/history/load?from_ms=0&to_ms=60000&resolution_s=60&window_ms=300000',
    '/api/v1/nodes/a%252Fb/history/probes/Cloudflare%20%2F%20SG?from_ms=0&to_ms=60000&resolution_s=60',
    '/api/v1/nodes/a%2Fb/history/traffic?from_ms=0&to_ms=180000',
    '/api/v1/nodes/a%2Fb/history/traffic/days?from_ms=0&to_ms=86400000',
    '/api/v1/nodes/a%2Fb/history/availability?from_ms=0&to_ms=86400000',
  ])

  await assert.rejects(
    () => client.probe('a/b', '', 0, 60000, 60),
    err => err instanceof BlingApiError && err.status === 400 && err.code === 'invalid_target',
  )
})

test('createNodeStream supports WS candidate fallback, scoped subscribe/unsubscribe, and visibility pause', async () => {
  assert.equal(toWsUrl('/api/v1/nodes/stats', true, 'https://example.com/sub/'), 'wss://example.com/api/v1/nodes/stats?stopped=1')

  const sockets = []
  class FakeWebSocket {
    constructor(url) {
      this.url = url
      this.readyState = 0
      this.sent = []
      sockets.push(this)
    }
    send(msg) { this.sent.push(JSON.parse(msg)) }
    close() { this.readyState = 3; this.onclose?.() }
  }

  let hidden = false
  let visListener = null
  const full = []
  const partial = []
  const states = []
  let cached = false

  const stream = createNodeStream(
    () => ({ apiBase: '/api/v1/nodes', wsPath: 'auto', pollIntervalMs: 5000 }),
    {
      onFullSnapshot(s) { cached = true; full.push(s) },
      onPartialSnapshot(s) { partial.push(s) },
      onDiscovery() {},
      onTransport(st, ep) { states.push([st, ep]) },
      onError() {},
      hasCachedNodes: () => cached,
    },
    {
      fetchImpl: async (url) => String(url).endsWith('/stats')
        ? jsonRes({ updated: 100, servers: [{ id: 'n1' }] })
        : jsonRes({ updated: 100, nodes: [{ id: 'n1', online: true, metadata: { name: null, order: null, region: null, tags: [] } }] }),
      WebSocketImpl: FakeWebSocket,
      getBaseHref: () => 'http://127.0.0.1:5173/',
      isHidden: () => hidden,
      subscribeVisibility: (fn) => { visListener = fn; return () => { visListener = null } },
      wsCandidateDelayMs: 5,
      discoveryIntervalMs: 60_000,
    },
  )

  stream.start()
  assert.equal(sockets[0].url, 'ws://127.0.0.1:5173/api/v1/nodes/stream')

  // First candidate fails before any frame -> falls back to `/stats`.
  sockets[0].close()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(sockets.length, 2)
  assert.equal(sockets[1].url, 'ws://127.0.0.1:5173/api/v1/nodes/stats')

  sockets[1].readyState = 1
  sockets[1].onopen?.()
  // Malformed frame is ignored safely.
  sockets[1].onmessage?.({ data: '{not-json' })
  sockets[1].onmessage?.({ data: JSON.stringify({ updated: 200, servers: [{ id: 'n1' }] }) })
  assert.deepEqual(states.at(-1), ['live', '/api/v1/nodes/stats'])

  // Scope mutation wraps subscribe in stop/start and routes frames to onPartialSnapshot.
  stream.setScope(['n1'])
  assert.deepEqual(sockets[1].sent, [
    { command: 'stop' },
    { command: 'subscribe', args: { nodes: ['n1'] } },
    { command: 'start' },
  ])
  sockets[1].onmessage?.({ data: JSON.stringify({ updated: 300, servers: [{ id: 'n1' }] }) })
  assert.equal(partial.length, 1)

  // Visibility toggle sends stop/start over open WS.
  hidden = true
  visListener?.()
  hidden = false
  visListener?.()
  assert.deepEqual(sockets[1].sent.slice(-2), [{ command: 'stop' }, { command: 'start' }])

  // Unscoping unsubscribes safely.
  stream.setScope(null)
  assert.deepEqual(sockets[1].sent.slice(-3), [
    { command: 'stop' },
    { command: 'unsubscribe', args: { nodes: ['n1'] } },
    { command: 'start' },
  ])

  stream.stop()
  assert.equal(visListener, null)
  assert.ok(full.length >= 1)
})

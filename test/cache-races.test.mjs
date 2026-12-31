import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createNodeStream } from '../src/services/stream.ts'
import { BlingApiError } from '../src/services/errors.ts'
import { useNodesStore } from '../src/stores/nodes.ts'
import { usePingSparkStore } from '../src/stores/pingSpark.ts'
import { makeNode } from './helpers.mjs'

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const tick = () => new Promise(resolve => setImmediate(resolve))
const response = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })

function streamHarness(t) {
  const requests = []
  const snapshots = []
  const discoveries = []
  const errors = []
  const sockets = []
  class Socket {
    readyState = 1
    constructor() { sockets.push(this) }
    send() {}
    close() {}
    push(updated) { this.onmessage?.({ data: JSON.stringify({ updated, servers: [] }) }) }
  }
  const stream = createNodeStream(() => ({ apiBase: '/nodes', wsPath: 'auto', pollIntervalMs: 60_000 }), {
    onFullSnapshot: s => snapshots.push(s.updated), onPartialSnapshot() {},
    onDiscovery: d => discoveries.push(d.updated), onTransport() {}, onError: e => errors.push(e), hasCachedNodes: () => false,
  }, {
    fetchImpl: url => { const d = deferred(); requests.push({ ...d, url }); return d.promise },
    WebSocketImpl: Socket, getBaseHref: () => 'http://test', subscribeVisibility: () => () => {},
  })
  t.after(() => stream.stop())
  stream.start()
  return { stream, requests, snapshots, discoveries, errors, sockets }
}

test('1334f29: late HTTP success or failure cannot overwrite a full WebSocket push', async t => {
  for (const fail of [true, false]) {
    const h = streamHarness(t)
    h.sockets[0].push(200)
    if (fail) h.requests[0].reject(new Error('stale HTTP failure'))
    else h.requests[0].resolve(response({ updated: 100, servers: [] }))
    await tick()
    assert.deepEqual(h.snapshots, [200])
    assert.deepEqual(h.errors, [])
    h.stream.stop()
  }
})

test('stop/start drops HTTP results and discovery from the previous stream generation', async t => {
  const h = streamHarness(t)
  h.stream.stop()
  h.stream.start()
  for (const [index, request] of h.requests.entries()) {
    request.resolve(response(index % 2 ? { updated: index, nodes: [] } : { updated: index, servers: [] }))
  }
  await tick()
  assert.deepEqual(h.snapshots, [2])
  assert.deepEqual(h.discoveries, [3])
})

test('newer refresh wins when concurrent HTTP responses arrive out of order', async t => {
  const h = streamHarness(t)
  const refresh = h.stream.refreshNow()
  h.requests[2].resolve(response({ updated: 200, servers: [] }))
  h.requests[3].resolve(response({ updated: 200, nodes: [] }))
  await refresh
  h.requests[0].resolve(response({ updated: 100, servers: [] }))
  h.requests[1].resolve(response({ updated: 100, nodes: [] }))
  await tick()
  assert.deepEqual(h.snapshots, [200])
  assert.deepEqual(h.discoveries, [200])
})

test('single-node response cannot refill the cache after an identity change', async t => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  t.after(() => nodes.stop())
  const old = deferred()
  const loading = nodes.fetchSingleNode('node-01', undefined, () => old.promise)
  nodes.restart({ clear: true }, {
    fetchImpl: async url => response(String(url).endsWith('/stats') ? { updated: 200, servers: [] } : { updated: 200, nodes: [] }),
    WebSocketImpl: class { close() {} }, getBaseHref: () => 'http://test', subscribeVisibility: () => () => {},
  })
  nodes.stop()
  old.resolve(response({ updated: 100, servers: [makeNode()] }))
  await loading
  assert.equal(nodes.nodes, null)
})

test('Sparkline reset rejects late successes and 503s without clearing a newer in-flight lock', async () => {
  for (const fail of [false, true]) {
    setActivePinia(createPinia())
    const nodes = useNodesStore()
    const sparks = usePingSparkStore()
    const node = makeNode()
    node.status.ping_probes = [{ target: 'CF', timestamp: 1, ping_count: 1, loss_count: 0, latency_sum_ms: 10 }]
    nodes.commitFull({ updated: 1, servers: [node] })
    const old = deferred(), fresh = deferred()
    let calls = 0
    sparks.setClient({ probe: () => (++calls === 1 ? old.promise : fresh.promise) })
    const first = sparks.refresh()
    sparks.reset()
    const second = sparks.refresh()
    if (fail) old.reject(new BlingApiError(503, 'storage_unavailable'))
    else old.resolve({ data: { points: [] }, meta: {} })
    await first
    assert.equal(sparks.storageUnavailable, false)
    assert.equal(sparks.sparks.size, 0)
    await sparks.refresh()
    assert.equal(calls, 2, 'old finally must not unlock the new request')
    fresh.resolve({ data: { points: [] }, meta: {} })
    await second
    assert.equal(sparks.sparks.size, 1)
  }
})

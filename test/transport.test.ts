import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { query, type RequestKey, type Kind, type History } from '../src/contract/bling'
import { history, onRequestDenied, settings, RequestError } from '../src/io/http'
import { Archive } from '../src/state/archive'

const packet = (id: string): History<'resources'> => ({
  data: { node_key: id, interval_seconds: 60, points: [] },
  meta: { from_ms: 0, to_ms: 0, generated_at_ms: 0 },
})
test('protected HTTP 401 reports identity refusal; config, aborts and other statuses do not', async (t) => {
  let status = 401,
    count = 0
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status }))
  const stop = onRequestDenied(() => count++)
  t.after(stop)
  const signal = new AbortController().signal
  await settings(signal)
  assert.equal(count, 0)
  const request = (signal: AbortSignal) => history(query('n', 'resources', 1), Date.now(), signal)
  await assert.rejects(request(signal), { status: 401 })
  assert.equal(count, 1)
  await assert.rejects(request(AbortSignal.abort()))
  assert.equal(count, 1)
  status = 403
  await assert.rejects(request(signal), { status: 403 })
  assert.equal(count, 1)
  stop()
  status = 401
  await assert.rejects(request(signal))
  assert.equal(count, 1)
})

test('clear retains leases, discards old data and rejects late results across identity changes', async () => {
  const jobs: { signal: AbortSignal; finish: () => void }[] = []
  const queue = new Archive(
    <K extends Kind>(_q: RequestKey<K>, _end: number, signal: AbortSignal) =>
      new Promise<History<K>>((done) => jobs.push({ signal, finish: () => done(packet('n') as History<K>) })),
  )
  const key = query('n', 'resources', 1)
  const release = queue.acquire([key])
  queue.setVisible(false)
  queue.clear()
  queue.setVisible(true)
  assert.equal(jobs.length, 2, 'the same consumer is still leased')
  assert.ok(jobs[0].signal.aborted)
  jobs[0].finish()
  await turn()
  assert.equal(queue.read(key).value, undefined)
  jobs[1].finish()
  await turn()
  assert.deepEqual(queue.read(key).value, packet('n'))
  queue.setVisible(false)
  queue.clear()
  assert.equal(queue.read(key).value, undefined)
  assert.equal(queue.read(key).issue, undefined)
  release()
  await turn()
})

test('identity reset suspends history across visibility changes until the new node list is accepted', async () => {
  const jobs: { id: string; signal: AbortSignal; finish: () => void }[] = []
  const queue = new Archive(
    <K extends Kind>(q: RequestKey<K>, _end: number, signal: AbortSignal) =>
      new Promise<History<K>>((done) =>
        jobs.push({ id: q.id, signal, finish: () => done(packet(q.id) as History<K>) }),
      ),
  )
  const publicKey = query('public', 'resources', 1)
  const release = queue.acquire([publicKey, query('private', 'resources', 1)])
  queue.setVisible(false)
  queue.setPaused(true)
  queue.clear()
  queue.setVisible(true)
  queue.setVisible(false)
  queue.setVisible(true)
  queue.refresh()
  const another = queue.acquire([publicKey])
  jobs.forEach((job) => {
    assert.ok(job.signal.aborted)
    job.finish()
  })
  await turn()
  assert.equal(jobs.length, 2, 'visibility, refresh, leases and cancelled completions cannot resume history')
  assert.equal(queue.read(publicKey).value, undefined)
  queue.limitTo(new Set(['public']))
  queue.setPaused(false)
  assert.deepEqual(jobs.map((job) => job.id), ['public', 'private', 'public'])
  jobs[2].finish()
  await turn()
  assert.deepEqual(queue.read(publicKey).value, packet('public'))
  release()
  another()
  queue.setVisible(false)
  await turn()
})

test('releasing a removed job cannot revoke a replacement job with the same query', async () => {
  const jobs: AbortSignal[] = []
  const queue = new Archive(<K extends Kind>(_q: RequestKey<K>, _end: number, signal: AbortSignal) => {
    jobs.push(signal)
    return new Promise<History<K>>(() => {})
  })
  const key = query('n', 'resources', 1)
  const old = queue.acquire([key])
  queue.limitTo(new Set())
  const next = queue.acquire([key])
  old()
  await turn()
  assert.equal(jobs[1].aborted, false)
  next()
  await turn()
  assert.equal(jobs[1].aborted, true)
})
test('M01 M07: bounded, deduplicated, abortable and hidden-safe leases', async () => {
  const jobs: Array<{ finish: () => void; signal: AbortSignal; id: string }> = []
  const queue = new Archive(
    <K extends Kind>(q: RequestKey<K>, end: number, signal: AbortSignal) =>
      new Promise<History<K>>((done, fail) => {
        assert.ok(end > 0)
        signal.addEventListener('abort', () => fail(signal.reason))
        jobs.push({ id: q.id, signal, finish: () => done(packet(q.id) as History<K>) })
      }),
  )
  const queries = Array.from({ length: 12 }, (_, i) => query(String(i), 'resources', 6))
  const cancel = queue.acquire(queries),
    also = queue.acquire([queries[0]])
  assert.equal(jobs.length, 4)
  assert.equal(queue.read(queries[0]).busy, true)
  jobs[1].finish()
  await turn()
  assert.equal(jobs.length, 5)
  assert.equal(queue.read(queries[1]).busy, false)
  cancel()
  await turn()
  assert.ok(!jobs[0].signal.aborted)
  assert.ok(jobs.slice(2).every((x) => x.signal.aborted))
  queue.setVisible(false)
  await turn()
  assert.equal(jobs[0].signal.aborted, true)
  queue.setVisible(true)
  await turn()
  assert.equal(jobs.length, 6)
  assert.equal(jobs[5].id, '0')
  queue.limitTo(new Set())
  await turn()
  assert.ok(jobs[5].signal.aborted)
  also()
})
test('M07: refresh retains the previous valid response through failures', async () => {
  const key = query('a', 'resources', 1)
  let count = 0
  const queue = new Archive(async <K extends Kind>() => {
    if (++count === 2) throw new RequestError(503, 'storage_unavailable')
    return packet('a') as History<K>
  })
  const stop = queue.acquire([key])
  await turn()
  const value = queue.read(key).value
  assert.deepEqual(value, packet('a'))
  queue.refresh()
  assert.equal(queue.read(key).busy, true)
  assert.equal(queue.read(key).value, value)
  await turn()
  assert.equal(queue.read(key).issue?.status, 503)
  assert.equal(queue.read(key).value, value)
  queue.refresh()
  await turn()
  assert.equal(count, 3)
  assert.equal(queue.read(key).issue, undefined)
  stop()
})
test('M04 M07: errors, content type, identity and empty ranges are distinct', async (t) => {
  const respond = t.mock.method(globalThis, 'fetch')
  const request = () => history(query('n', 'resources', 1), 12345678, new AbortController().signal)
  function reply(status: number, type: string, body: string) {
    respond.mock.mockImplementation(
      async () => new Response(body, { status, headers: { 'Content-Type': type } }),
    )
  }
  reply(403, 'text/plain', '')
  await assert.rejects(request, { status: 403, code: 'http' })
  reply(404, 'application/problem+json', '{"code":"not_found"}')
  await assert.rejects(request, { status: 404, code: 'not_found' })
  reply(400, 'application/problem+json; charset=UTF-8', '{"code":"invalid_range","parameter":"from_ms"}')
  await assert.rejects(request, { parameter: 'from_ms' })
  reply(503, 'application/problem+json', '{"code":"storage_unavailable"}')
  await assert.rejects(request, { code: 'storage_unavailable' })
  reply(500, 'text/html', '<h1>Service error</h1>')
  await assert.rejects(request, { status: 500 })
  reply(200, 'text/html', '<body>')
  await assert.rejects(request, { code: 'content' })
  reply(200, 'application/json', JSON.stringify(packet('other')))
  await assert.rejects(request, { code: 'history' })
  reply(200, 'application/json', JSON.stringify(packet('n')))
  assert.deepEqual(await request(), packet('n'))
  await assert.rejects(() => history(query('n', 'probes', 1, 'T'), 12345678, new AbortController().signal), {
    code: 'history',
  })
})

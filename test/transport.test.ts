import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { query, type RequestKey, type Kind, type History } from '../src/contract/bling'
import { history, RequestError } from '../src/io/http'
import { Archive } from '../src/state/archive'

const packet = (id: string): History<'resources'> => ({
  data: { node_key: id, interval_seconds: 60, points: [] },
  meta: { from_ms: 0, to_ms: 0, generated_at_ms: 0 },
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

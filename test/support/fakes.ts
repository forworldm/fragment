import type { Timers, SocketLike } from '../../src/io/terminal/connection'
import type { TerminalAdapter, TerminalEvents } from '../../src/contract/terminal'

export function fakeClock() {
  let now = 1_000_000
  let id = 0
  const pending = new Map<number, { at: number; fn: () => void }>()
  const timers: Timers = {
    now: () => now,
    setTimeout: (fn, ms) => {
      pending.set(++id, { at: now + ms, fn })
      return id
    },
    clearTimeout: (key) => {
      pending.delete(key as number)
    },
  }
  return {
    timers,
    jump(ms: number) {
      now += ms
    },
    pending: () => pending.size,
    advance(ms: number) {
      const target = now + ms
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        pending.delete(next[0])
        now = Math.max(now, next[1].at)
        next[1].fn()
      }
      now = target
    },
  }
}

export class FakeSocket implements SocketLike {
  readyState = 0
  bufferedAmount = 0
  binaryType = ''
  sent: (string | Uint8Array)[] = []
  onopen: SocketLike['onopen'] = null
  onmessage: SocketLike['onmessage'] = null
  onerror: SocketLike['onerror'] = null
  onclose: SocketLike['onclose'] = null
  send(data: string | Uint8Array) {
    this.sent.push(data)
  }
  close() {
    this.readyState = 3
  }
  open() {
    this.readyState = 1
    this.onopen?.({})
  }
  receive(data: string | Uint8Array) {
    this.onmessage?.({ data: typeof data === 'string' ? data : data.slice().buffer })
  }
  drop(code = 1006) {
    this.readyState = 3
    this.onclose?.({ code })
  }
  frames(type: number) {
    return this.sent.filter((f): f is Uint8Array => typeof f !== 'string' && f[1] === type)
  }
}

export function readyBody({
  reattached = false,
  sessionId = 'a'.repeat(32),
  token = 'b'.repeat(64),
  offset = 0n,
  size = 0n,
  window = 262_144,
} = {}) {
  const body = new Uint8Array(121)
  const view = new DataView(body.buffer)
  view.setUint8(0, reattached ? 1 : 0)
  view.setUint32(1, 3)
  view.setUint32(5, window)
  body.set(new TextEncoder().encode(sessionId + token), 9)
  view.setBigUint64(105, offset)
  view.setBigUint64(113, size)
  return body
}

/** Terminal double. With `manual`, writes stay pending until `drain()`. */
export function fakeTerminal(events?: TerminalEvents) {
  const queue: (() => void)[] = []
  const term = {
    element: null,
    isReady: true,
    manual: false,
    output: '',
    inputEnabled: false,
    views: 0,
    events,
    load: async () => {},
    write(bytes: Uint8Array, consumed: () => void) {
      term.output += new TextDecoder().decode(bytes)
      if (term.manual) queue.push(consumed)
      else consumed()
    },
    drain() {
      queue.splice(0).forEach((done) => done())
    },
    flush: async () => {
      term.drain()
      return true
    },
    replaceView() {
      term.views++
      term.output = ''
    },
    fit: () => null,
    size: () => ({ cols: 80, rows: 24 }),
    setInputEnabled(value: boolean) {
      term.inputEnabled = value
    },
    focus() {},
    dispose() {},
  }
  return term satisfies TerminalAdapter<null>
}

export function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v)
    },
  }
}

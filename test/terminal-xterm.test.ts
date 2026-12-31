import assert from 'node:assert/strict'
import test from 'node:test'
import { createXtermTerminal } from '../src/platform/xterm'

async function harness(t) {
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: () => ({ className: '', replaceChildren() {} }),
  })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  t.after(() => {
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument)
    else delete globalThis.document
  })
  const instances = []
  class Terminal {
    callbacks = []
    fail = false
    options = {}
    constructor(options) {
      this.options = options
      instances.push(this)
    }
    onTitleChange(fn) {
      this.title = fn
    }
    onData(fn) {
      this.input = fn
    }
    onBinary() {}
    loadAddon() {}
    dispose() {}
    write(_bytes, done) {
      if (this.fail) throw new Error('xterm write failed')
      this.callbacks.push(done)
    }
  }
  const consumed = []
  const inputs = []
  const port = createXtermTerminal(
    { onInput: (b) => inputs.push(b), onTitle() {} },
    {
      load: async () => ({ Terminal, FitAddon: class {} }),
    },
  )
  t.after(() => port.dispose())
  await port.load()
  return {
    port,
    instances,
    consumed,
    inputs,
    write: () => port.write(Uint8Array.of(1), () => consumed.push(1)),
  }
}

test('xterm write failure settles existing flushes false and never fakes consumption', async (t) => {
  const h = await harness(t)
  h.write()
  const flushing = h.port.flush()
  h.instances[0].fail = true
  assert.throws(h.write, /xterm write failed/)
  assert.equal(await flushing, false)
  assert.equal(await h.port.flush(), false)
  assert.deepEqual(h.consumed, [])
  h.instances[0].callbacks[0]()
  assert.equal(await h.port.flush(), false, 'failed output must not become resumable')
})

test('font changes preserve pending output and survive view replacement', async (t) => {
  const h = await harness(t)
  h.write()
  h.port.setFontSize!(16)
  assert.equal(h.instances[0].options.fontSize, 16)
  const flushing = h.port.flush()
  h.instances[0].callbacks[0]()
  assert.equal(await flushing, true)
  assert.equal(h.instances.length, 1, 'resizing text never rebuilds the screen')
  h.port.replaceView()
  assert.equal(h.instances[1].options.fontSize, 16)
})

test('view replacement revokes old write/input callbacks and cancels flush waiters', async (t) => {
  const h = await harness(t)
  h.port.setInputEnabled(true)
  h.write()
  const flushing = h.port.flush()
  h.port.replaceView()
  assert.equal(await flushing, false)
  h.instances[0].callbacks[0]()
  h.instances[0].input('stale')
  assert.deepEqual(h.consumed, [])
  assert.deepEqual(h.inputs, [])
  h.write()
  const done = h.instances[1].callbacks[0]
  done()
  done()
  assert.equal(await h.port.flush(), true)
  assert.deepEqual(h.consumed, [1])
})

test('changing theme preserves pending output and applies to replacement views', async (t) => {
  const h = await harness(t)
  h.write()
  const flushing = h.port.flush()
  h.port.setTheme({ background: '#14161d', foreground: '#e8e4d8' })
  assert.equal(h.instances.length, 1)
  assert.equal(h.instances[0].options.theme.background, '#14161d')
  h.instances[0].callbacks[0]()
  assert.equal(await flushing, true)
  assert.deepEqual(h.consumed, [1])
  h.port.replaceView()
  assert.equal(h.instances[1].options.theme.background, '#14161d')
})

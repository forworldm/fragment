/** xterm.js adapter: lazy loading, ordered writes + flush, view replacement and measuring. */
import type { FitAddon } from '@xterm/addon-fit'
import type { ITheme, Terminal } from '@xterm/xterm'
import { SSH_DEFAULT_SIZE, SSH_FLUSH_STALL_MS, SSH_SCROLLBACK } from '../config/ssh.ts'
import type { TerminalEvents, TerminalPort, TerminalSize } from '../types/ssh.ts'

/** A CRT screen in the site's dark pixel palette; it stays dark in the light theme too. */
const THEME: ITheme = {
  background: '#15151b', foreground: '#e8e4d8', cursor: '#4fd07b', cursorAccent: '#15151b',
  selectionBackground: '#3a3a4a', black: '#2d2d38', red: '#ef6461', green: '#4fd07b', yellow: '#f2c14e',
  blue: '#5b9cf0', magenta: '#a883f0', cyan: '#59cbd3', white: '#e8e4d8', brightBlack: '#8d8980',
  brightRed: '#ff8a86', brightGreen: '#7ee6a1', brightYellow: '#ffd977', brightBlue: '#8bbcff',
  brightMagenta: '#c6a8ff', brightCyan: '#8ae6ec', brightWhite: '#fffdf7',
}

interface Library { Terminal: typeof Terminal, FitAddon: typeof FitAddon }
let library: Promise<Library> | null = null

/** Downloaded only when the first terminal opens; a failed load may be retried. */
export function loadXterm(): Promise<Library> {
  library ??= Promise.all([
    import('@xterm/xterm'),
    import('@xterm/addon-fit'),
    import('@xterm/xterm/css/xterm.css'),
  ]).then(([core, fit]) => ({ Terminal: core.Terminal, FitAddon: fit.FitAddon }))
    .catch((err: unknown) => {
      library = null
      throw err
    })
  return library
}

interface Waiter { arm(): void, done(ok: boolean): void }

export function createXtermTerminal({ onInput, onTitle }: TerminalEvents): TerminalPort<HTMLElement> {
  const element = document.createElement('div')
  element.className = 'ssh-xterm-host'
  const encoder = new TextEncoder()
  const waiters = new Set<Waiter>()
  let lib: Library | null = null
  let term: Terminal | null = null
  let fitAddon: FitAddon | null = null
  let opened = false
  let inputEnabled = false
  let disposed = false
  let size: TerminalSize = SSH_DEFAULT_SIZE
  let generation = 0
  let pending = 0

  function build(): void {
    term = new lib!.Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 13,
      lineHeight: 1.2,
      scrollback: SSH_SCROLLBACK,
      theme: THEME,
      disableStdin: !inputEnabled,
    })
    fitAddon = new lib!.FitAddon()
    term.loadAddon(fitAddon)
    const owner = generation
    term.onTitleChange((title) => { if (owner === generation && !disposed) onTitle(title) })
    term.onData(data => onInput(encoder.encode(data)))
    term.onBinary(data => onInput(Uint8Array.from(data, ch => ch.charCodeAt(0) & 0xff)))
    opened = false
  }

  function destroy(): void {
    generation += 1
    pending = 0
    term?.dispose()
    term = fitAddon = null
    element.replaceChildren()
    for (const waiter of waiters) waiter.done(false)
  }

  function fit(): TerminalSize | null {
    if (!term || !element.isConnected || element.offsetWidth === 0) return null
    if (!opened) {
      term.open(element)
      opened = true
    }
    try { fitAddon!.fit() }
    catch { return null }
    const clamp = (n: number) => Math.min(1000, Math.max(1, n))
    size = { cols: clamp(term.cols), rows: clamp(term.rows) }
    return size
  }

  return {
    element,
    get isReady() { return Boolean(term) },
    async load() {
      lib ??= await loadXterm()
      if (!disposed && !term) build()
    },
    write(bytes, consumed) {
      if (!term) throw new Error('terminal not loaded')
      const owner = generation
      pending += 1
      term.write(bytes, () => {
        if (owner !== generation) return
        pending -= 1
        consumed()
        for (const waiter of waiters) {
          if (pending === 0) waiter.done(true)
          else waiter.arm()
        }
      })
    },
    /** Stall time only counts while visible; cancelling the wait never fakes consumption. */
    flush(signal) {
      if (signal?.aborted || disposed) return Promise.resolve(false)
      if (pending === 0) return Promise.resolve(true)
      return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const cancel = () => waiter.done(false)
        const waiter: Waiter = {
          arm() {
            clearTimeout(timer)
            if (!document.hidden) timer = setTimeout(cancel, SSH_FLUSH_STALL_MS)
          },
          done(ok) {
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', waiter.arm)
            signal?.removeEventListener('abort', cancel)
            waiters.delete(waiter)
            resolve(ok)
          },
        }
        waiters.add(waiter)
        document.addEventListener('visibilitychange', waiter.arm)
        signal?.addEventListener('abort', cancel)
        waiter.arm()
      })
    },
    replaceView() {
      if (!term) return
      destroy()
      onTitle('')
      build()
    },
    fit,
    size: () => fit() ?? size,
    setInputEnabled(enabled) {
      inputEnabled = enabled
      if (term) term.options.disableStdin = !enabled
    },
    focus: () => term?.focus(),
    dispose() {
      if (disposed) return
      disposed = true
      destroy()
    },
  }
}

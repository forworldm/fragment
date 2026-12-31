/** xterm.js adapter: lazy loading, ordered writes + flush, view replacement and measuring. */
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import {
  SSH_DEFAULT_SIZE,
  SSH_FLUSH_STALL_MS,
  SSH_SCROLLBACK,
  type TerminalAdapter,
  type TerminalEvents,
  type TerminalSize,
} from '../contract/terminal'

export type XtermInstance = Pick<
  Terminal,
  | 'cols'
  | 'rows'
  | 'options'
  | 'loadAddon'
  | 'onTitleChange'
  | 'onData'
  | 'onBinary'
  | 'write'
  | 'open'
  | 'focus'
  | 'dispose'
>
export interface XtermLibrary {
  Terminal: new (options: ConstructorParameters<typeof Terminal>[0]) => XtermInstance
  FitAddon: new () => Pick<FitAddon, 'fit' | 'activate' | 'dispose'>
}
type Library = XtermLibrary
let library: Promise<Library> | null = null

const FONT = "'JetBrains Mono Variable'"
/** Cell size is measured once on open, so the bundled face must be ready first. Never block on it for long. */
const fontReady = () =>
  Promise.race([
    document.fonts.load(`13px ${FONT}`).catch(() => []),
    new Promise((done) => setTimeout(done, 1500)),
  ])

/** Downloaded only when the first terminal opens; a failed load may be retried. */
export function loadXterm(): Promise<Library> {
  library ??= Promise.all([
    import('@xterm/xterm'),
    import('@xterm/addon-fit'),
    import('@xterm/xterm/css/xterm.css'),
    fontReady(),
  ])
    .then(([core, fit]) => ({ Terminal: core.Terminal, FitAddon: fit.FitAddon }))
    .catch((err: unknown) => {
      library = null
      throw err
    })
  return library
}

interface Waiter {
  arm(): void
  done(ok: boolean): void
}

export function createXtermTerminal(
  { onInput, onTitle }: TerminalEvents,
  {
    load = loadXterm,
    theme = {},
    fontSize = 13,
  }: { load?: () => Promise<XtermLibrary>; theme?: Readonly<Record<string, string>>; fontSize?: number } = {},
): TerminalAdapter<HTMLElement> {
  const element = document.createElement('div')
  element.className = 'tty-screen'
  const encoder = new TextEncoder()
  const waiters = new Set<Waiter>()
  let palette = { ...theme }
  let lib: Library | null = null
  let term: XtermInstance | null = null
  let fitAddon: Pick<FitAddon, 'fit' | 'activate' | 'dispose'> | null = null
  let opened = false
  let inputEnabled = false
  let disposed = false
  let size: TerminalSize = SSH_DEFAULT_SIZE
  let generation = 0
  let pending = 0
  let writeFailed = false

  function build(): void {
    term = new lib!.Terminal({
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: `${FONT}, ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`,
      fontSize,
      lineHeight: 1.2,
      scrollback: SSH_SCROLLBACK,
      theme: palette,
      disableStdin: !inputEnabled,
    })
    fitAddon = new lib!.FitAddon()
    term.loadAddon(fitAddon)
    const owner = generation
    term.onTitleChange((title) => {
      if (owner === generation && !disposed) onTitle(title)
    })
    term.onData((data) => {
      if (owner === generation && !disposed && inputEnabled) onInput(encoder.encode(data))
    })
    term.onBinary((data) => {
      if (owner === generation && !disposed && inputEnabled)
        onInput(Uint8Array.from(data, (ch) => ch.charCodeAt(0) & 0xff))
    })
    opened = false
  }

  function destroy(): void {
    generation += 1
    pending = 0
    writeFailed = false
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
    try {
      fitAddon!.fit()
    } catch {
      return null
    }
    const clamp = (n: number) => Math.min(1000, Math.max(1, n))
    size = { cols: clamp(term.cols), rows: clamp(term.rows) }
    return size
  }

  return {
    element,
    get isReady() {
      return Boolean(term)
    },
    async load() {
      lib ??= await load()
      if (!disposed && !term) build()
    },
    write(bytes, consumed) {
      if (!term) throw new Error('terminal not loaded')
      const owner = generation
      pending += 1
      let settled = false
      const finish = (ok: boolean) => {
        if (settled) return
        settled = true
        if (owner !== generation) return
        pending -= 1
        if (ok) consumed()
        else writeFailed = true
        for (const waiter of waiters) {
          if (!ok || pending === 0) waiter.done(ok)
          else waiter.arm()
        }
      }
      try {
        term.write(bytes, () => finish(true))
      } catch (err) {
        finish(false)
        throw err
      }
    },
    /** Stall time only counts while visible; cancelling the wait never fakes consumption. */
    flush(signal) {
      if (signal?.aborted || disposed || writeFailed) return Promise.resolve(false)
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
    setTheme(next) {
      palette = { ...next }
      if (term) term.options.theme = palette
    },
    setFontSize(next) {
      fontSize = next
      if (term) term.options.fontSize = next
    },
    dispose() {
      if (disposed) return
      disposed = true
      destroy()
    },
  }
}

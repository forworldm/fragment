import type { Snapshot } from '../contract/bling'
import type { Link } from '../contract/site'
import { poll, RequestError, root, snapshot } from './http'

// Only an unfiltered stream is authoritative for removals. No discovery round trip.
export function connect(accept: (data: Snapshot, via: Link) => void, status: (state: Link) => void) {
  const candidates = [root + '/stats', root + '/stream']
  let socket: WebSocket | undefined, controller: AbortController | undefined
  let handshake: number,
    retry: number,
    nextPoll: number,
    index = 0,
    tries = 0
  let disposed = false,
    live = false,
    paused = false,
    polling = false
  const visible = () => !disposed && !document.hidden
  function endPoll() {
    polling = false
    clearTimeout(nextPoll)
    controller?.abort()
    controller = undefined
  }
  async function fallback() {
    if (!visible() || live || controller) return
    polling = true
    let wait = 2000
    const request = new AbortController()
    controller = request
    try {
      const body = await poll(request.signal)
      if (!request.signal.aborted && visible() && !live) accept(body, 'polling')
    } catch (error) {
      // Signing in restarts the stream at once, so a 401 needs no fast retry.
      const denied = error instanceof RequestError && error.status === 401
      if (denied) wait = 15000
      if (!request.signal.aborted && !live) status(denied ? 'denied' : 'lost')
    } finally {
      if (controller === request) {
        controller = undefined
        if (polling && visible()) nextPoll = window.setTimeout(fallback, wait)
      }
    }
  }
  function expire() {
    clearTimeout(handshake)
    handshake = window.setTimeout(() => {
      if (!live && visible()) fail()
    }, 4000)
  }
  function fail() {
    const old = socket
    socket = undefined
    old?.close()
    clearTimeout(handshake)
    live = false
    paused = false
    if (!visible()) return
    if (!polling) void fallback()
    index = (index + 1) % candidates.length
    tries++
    retry = window.setTimeout(dial, tries % candidates.length === 0 ? 30000 : 100)
  }
  function dial() {
    clearTimeout(retry)
    if (!visible() || socket) return
    const url = new URL(candidates[index], location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    try {
      const ws = new WebSocket(url)
      socket = ws
      expire()
      ws.onopen = () => {
        if (socket === ws && document.hidden) pause()
      }
      ws.onmessage = (e) => {
        if (socket !== ws || !visible() || paused) return
        let frame: Snapshot
        try {
          frame = snapshot(JSON.parse(e.data))
        } catch {
          fail()
          return
        }
        clearTimeout(handshake)
        endPoll()
        live = true
        tries = 0
        accept(frame, 'live')
      }
      ws.onerror = ws.onclose = () => {
        if (socket === ws) fail()
      }
    } catch {
      fail()
    }
  }
  function pause() {
    clearTimeout(retry)
    clearTimeout(handshake)
    endPoll()
    if (socket && socket.readyState === WebSocket.OPEN && !paused) {
      paused = true
      socket.send(JSON.stringify({ command: 'stop' }))
    }
  }
  function resume() {
    if (!visible()) return
    if (!socket) {
      tries = 0
      dial()
      return
    }
    if (paused && socket.readyState === WebSocket.OPEN) {
      live = false
      paused = false
      socket.send(JSON.stringify({ command: 'start' }))
    }
    if (!live) expire()
  }
  const visibility = () => (document.hidden ? pause() : resume())
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('online', resume)
  dial()
  return () => {
    disposed = true
    clearTimeout(retry)
    clearTimeout(handshake)
    endPoll()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('online', resume)
    socket?.close()
    socket = undefined
  }
}

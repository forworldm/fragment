/**
 * Website login and WebSSH v2 for the browser suite and `npm run mock`: a scripted shell with replay,
 * flow control and one-time codes, plus `/__test/*` fault hooks that are not part of the protocol.
 */
import { randomBytes, randomInt } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'

/** none: login is not deployed. web: only WebSSH is protected. all: node data is protected too. */
export type AuthMode = 'none' | 'web' | 'all'

interface Session {
  id: string
  token: string
  nodeId: string
  output: Buffer
  base: bigint
  line: string
  cols: number
  rows: number
  ended: boolean
  link: Link | null
}

interface Link {
  ws: WebSocket
  sent: bigint
  window: number
  replayEnd: bigint
  closeWhenDrained: number | null
}

function frame(type: number, body: Uint8Array | number[] = []): Buffer {
  return Buffer.concat([Buffer.from([2, type, 0, 0, 0, 0, 0, 0]), Buffer.from(body)])
}

const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const u64 = (n: bigint) => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64BE(n)
  return b
}

export function createRemote({ mode = 'none' as AuthMode, retainBytes = 65_536 } = {}) {
  const cookies = new Set<string>()
  const sessions = new Map<string, Session>()
  const codes = new Set<string>()
  const sshSockets = new Set<WebSocket>()
  const opens: Record<string, unknown>[] = []
  const counters = { logins: 0, terminates: 0, drops: 0, pongs: 0 }
  let forcedError: string | null = null

  const cookieOf = (req: IncomingMessage) =>
    /bling_session=([0-9a-f]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
  const signedIn = (req: IncomingMessage) => cookies.has(cookieOf(req))
  const originOk = (req: IncomingMessage) => {
    try {
      return new URL(req.headers.origin ?? '').host === req.headers.host
    } catch {
      return false
    }
  }

  const issueCode = () => {
    let code: string
    do code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    while (codes.has(code))
    codes.add(code)
    return code
  }

  function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    const type = status >= 400 ? 'application/problem+json' : 'application/json'
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers })
    res.end(JSON.stringify(body))
  }
  const problem = (res: ServerResponse, status: number, code: string) =>
    json(res, status, { type: 'about:blank', title: code, status, code })

  // ---- terminal ----
  const end = (session: Session) => session.base + BigInt(session.output.length)

  /** Send pending output within the peer's window. */
  function flush(session: Session): void {
    const link = session.link
    if (!link || link.ws.readyState !== 1) return
    while (link.sent < end(session) && link.window > 0) {
      const from = Number(link.sent - session.base)
      const chunk = session.output.subarray(from, from + Math.min(link.window, 16_384))
      link.ws.send(frame(1, chunk))
      link.window -= chunk.length
      link.sent += BigInt(chunk.length)
    }
    if (link.closeWhenDrained !== null && link.sent >= end(session)) {
      link.ws.send(frame(3, [link.closeWhenDrained]))
      link.ws.close(1000)
      session.link = null
    }
  }

  /** Retain a bounded ring, but never drop bytes an attached peer has not been sent yet. */
  function trim(session: Session): void {
    let overflow = session.output.length - retainBytes
    if (session.link) overflow = Math.min(overflow, Number(session.link.sent - session.base))
    if (overflow <= 0) return
    session.output = session.output.subarray(overflow)
    session.base += BigInt(overflow)
  }

  function print(session: Session, text: string): void {
    session.output = Buffer.concat([session.output, Buffer.from(text)])
    flush(session)
    trim(session)
  }

  function run(session: Session, command: string): void {
    const [name = '', ...args] = command.trim().split(' ')
    const text = args.join(' ')
    if (name === 'exit') {
      print(session, 'logout\r\n')
      session.ended = true
      if (session.link) session.link.closeWhenDrained = 3
      return flush(session)
    }
    if (name === 'help') print(session, 'echo, title, size, seq, colors, clear, exit\r\n')
    else if (name === 'colors') print(session, '\x1b[31mRED \x1b[32mGREEN \x1b[34mBLUE\x1b[0m\r\n')
    else if (name === 'clear') print(session, '\x1b[2J\x1b[H')
    else if (name === 'echo') print(session, `${text}\r\n`)
    else if (name === 'title') print(session, `\x1b]0;${text}\x07`)
    else if (name === 'size') print(session, `${session.rows} ${session.cols}\r\n`)
    else if (name === 'seq') {
      print(session, Array.from({ length: Number(text) || 0 }, (_, i) => `${i + 1}\r\n`).join(''))
    } else if (name) print(session, `sh: ${name}: command not found\r\n`)
    print(session, '$ ')
  }

  function type(session: Session, data: Buffer): void {
    for (const char of data.toString('utf8')) {
      if (char === '\r') {
        const command = session.line
        session.line = ''
        print(session, '\r\n')
        run(session, command)
      } else if (char === '\x7f') {
        if (session.line) print(session, '\b \b')
        session.line = session.line.slice(0, -1)
      } else if (char >= ' ') {
        session.line += char
        print(session, char)
      }
    }
  }

  function handleSsh(ws: WebSocket, nodeId: string): void {
    sshSockets.add(ws)
    let session: Session | null = null
    let link: Link | null = null
    const reject = (error: string) => {
      ws.send(JSON.stringify({ error }))
      ws.close(1008)
    }
    ws.on('error', () => {})
    ws.on('close', () => {
      sshSockets.delete(ws)
      if (session && session.link === link) session.link = null
    })
    ws.on('message', (raw: Buffer, isBinary: boolean) => {
      if (!session) {
        if (isBinary) return reject('invalid_request')
        const text = raw.toString()
        let open: Record<string, any>
        try {
          open = JSON.parse(text)
        } catch {
          return reject('invalid_request')
        }
        if (!open || typeof open !== 'object' || Array.isArray(open)) return reject('invalid_request')
        if (open.version !== 2) return reject('unsupported_version')
        if (!['new', 'attach'].includes(open.mode)) return reject('unsupported_mode')
        if (
          !Number.isInteger(open.cols) ||
          !Number.isInteger(open.rows) ||
          open.cols < 1 ||
          open.cols > 1000 ||
          open.rows < 1 ||
          open.rows > 1000
        )
          return reject('invalid_request')
        if (
          open.initial_window !== undefined &&
          (!Number.isInteger(open.initial_window) ||
            open.initial_window < 1 ||
            open.initial_window > 16_777_216)
        )
          return reject('invalid_request')
        if (open.mode === 'attach' && Boolean(open.totp) === Boolean(open.resume_token))
          return reject('invalid_request')
        opens.push({ ...open, nodeId, raw: text })
        if (forcedError) {
          const error = forcedError
          forcedError = null
          return reject(error)
        }
        if (open.version !== 2) return reject('unsupported_version')
        let target: Session | undefined
        if (open.mode === 'new') {
          if (!codes.delete(open.totp)) return reject('auth_failed')
          target = {
            id: randomBytes(16).toString('hex'),
            token: randomBytes(32).toString('hex'),
            nodeId,
            output: Buffer.alloc(0),
            base: 0n,
            line: '',
            cols: open.cols,
            rows: open.rows,
            ended: false,
            link: null,
          }
          sessions.set(target.id, target)
        } else {
          target = sessions.get(open.session_id)
          if (!target || target.ended || target.nodeId !== nodeId) return reject('auth_failed')
          if (open.resume_token) {
            if (open.resume_token !== target.token) return reject('auth_failed')
          } else {
            if (!codes.delete(open.totp)) return reject('auth_failed')
            target.token = randomBytes(32).toString('hex')
          }
        }
        session = target
        session.link?.ws.close(1000)
        session.cols = open.cols
        session.rows = open.rows
        const wanted = BigInt(/"output_offset":(\d+)/.exec(text)?.[1] ?? 0)
        const from = wanted >= session.base && wanted <= end(session) ? wanted : session.base
        const replay = end(session) - from
        link = session.link = {
          ws,
          sent: from,
          window: open.initial_window ?? 262_144,
          replayEnd: end(session),
          closeWhenDrained: null,
        }
        ws.send(
          frame(
            4,
            Buffer.concat([
              Buffer.from([open.mode === 'attach' ? 1 : 0]),
              u32(3),
              u32(262_144),
              Buffer.from(session.id + session.token),
              u64(from),
              u64(replay),
            ]),
          ),
        )
        if (open.mode === 'new') print(session, `Welcome to ${nodeId} (mock shell)\r\n$ `)
        else flush(session)
        return
      }
      if (session.link !== link || !link) return
      const protocolError = () => {
        ws.send(frame(3, [4]))
        ws.close(1002)
      }
      if (
        !isBinary ||
        raw.length < 8 ||
        raw.length > 69_640 ||
        raw[0] !== 2 ||
        raw.readUInt16BE(2) !== 0 ||
        raw.readUInt16BE(4) !== 0
      )
        return protocolError()
      const kind = raw[1]
      const extLength = raw.readUInt16BE(6)
      if (extLength !== 0) return protocolError()
      const body = raw.subarray(8)
      if (kind === 1 && body.length > 65_536) return protocolError()
      if (kind === 2 && body.length !== 4) return protocolError()
      if (kind === 3 && body.length !== 1) return protocolError()
      if (
        kind === 5 &&
        (body.length !== 4 || body.readUInt32BE(0) < 1 || link.window + body.readUInt32BE(0) > 16_777_216)
      )
        return protocolError()
      if ((kind === 6 || kind === 7) && body.length !== 0) return protocolError()
      if (!kind || (kind > 7 && kind < 128) || kind === 4) return protocolError()
      if (kind === 1) {
        if (link.sent < link.replayEnd) {
          // input while replaying is a protocol violation
          ws.send(frame(3, [4]))
          return ws.close(1000)
        }
        ws.send(frame(5, u32(body.length)))
        type(session, body)
      } else if (kind === 2) {
        session.cols = body.readUInt16BE(0)
        session.rows = body.readUInt16BE(2)
      } else if (kind === 3 && body[0] === 1) {
        counters.terminates++
        session.ended = true
        ws.close(1000)
      } else if (kind === 5) {
        link.window += body.readUInt32BE(0)
        flush(session)
      } else if (kind === 6) ws.send(frame(7))
      else if (kind === 7) counters.pongs++
    })
  }

  async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    try {
      return JSON.parse(Buffer.concat(chunks).toString() || '{}')
    } catch {
      return {}
    }
  }

  async function testHook(name: string, req: IncomingMessage, res: ServerResponse) {
    const body = await readJson(req)
    if (name === 'totp') return json(res, 200, { totp: issueCode() })
    if (name === 'drop') {
      for (const ws of sshSockets) ws.terminate()
      counters.drops++
    }
    if (name === 'fail-next-open') forcedError = body.error
    if (name === 'expire') cookies.clear()
    if (name === 'ping') for (const ws of sshSockets) ws.send(frame(6))
    if (name === 'output') print(sessions.get(body.sessionId)!, body.text)
    json(res, 200, {
      counters,
      opens,
      sessions: [...sessions.values()].map((s) => ({
        id: s.id,
        nodeId: s.nodeId,
        ended: s.ended,
        attached: Boolean(s.link),
        cols: s.cols,
        rows: s.rows,
      })),
    })
  }

  async function auth(action: string, req: IncomingMessage, res: ServerResponse) {
    if (mode === 'none') {
      res.writeHead(403, { 'Content-Length': '0' })
      return res.end()
    }
    const clear = { 'Set-Cookie': 'bling_session=; Path=/; HttpOnly; Max-Age=0' }
    if (action === 'me') {
      if (!signedIn(req)) return problem(res, 401, 'unauthorized')
      return json(res, 200, {
        data: { username: 'admin', idle_expires_ms: Date.now() + 3_600_000, expires_ms: null },
      })
    }
    if (!originOk(req)) return problem(res, 403, 'forbidden_origin')
    if (action === 'login') {
      const { username, password } = await readJson(req)
      if (username !== 'admin' || password !== 'example-password')
        return problem(res, 401, 'invalid_credentials')
      const token = randomBytes(16).toString('hex')
      cookies.add(token)
      counters.logins++
      return json(
        res,
        200,
        { data: { username } },
        { 'Set-Cookie': `bling_session=${token}; Path=/; HttpOnly; SameSite=Lax` },
      )
    }
    if (action === 'logout') {
      cookies.delete(cookieOf(req))
      return json(res, 200, { data: { ok: true } }, clear)
    }
    if (!signedIn(req)) return problem(res, 401, 'unauthorized')
    const revoked = cookies.size
    cookies.clear()
    json(res, 200, { data: { revoked } }, clear)
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 69_640 })
  const refuse = (socket: Duplex, status: number) =>
    socket.end(`HTTP/1.1 ${status} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
  return {
    issueCode,
    counters,
    opens,
    sessions,
    /** Resolves to true when the request was answered here. */
    async http(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      const { pathname } = new URL(req.url ?? '/', 'http://mock')
      if (pathname.startsWith('/__test/')) await testHook(pathname.slice(8), req, res)
      else if (pathname.startsWith('/api/v1/auth/')) await auth(pathname.slice(13), req, res)
      else if (mode === 'all' && pathname.startsWith('/api/') && !signedIn(req))
        problem(res, 401, 'unauthorized')
      else return false
      return true
    },
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
      const ssh = /^\/api\/v1\/nodes\/([^/]+)\/ssh$/.exec(req.url ?? '')
      if (mode === 'all' || (mode === 'web' && ssh)) {
        if (!originOk(req)) return (refuse(socket, 403), true)
        if (!signedIn(req)) return (refuse(socket, 401), true)
      }
      if (!ssh) return false
      wss.handleUpgrade(req, socket, head, (ws) => handleSsh(ws, decodeURIComponent(ssh[1])))
      return true
    },
    expire: () => cookies.clear(),
    drop: () => {
      for (const ws of sshSockets) ws.terminate()
    },
    close: () => {
      for (const ws of wss.clients) ws.terminate()
      wss.close()
    },
  }
}

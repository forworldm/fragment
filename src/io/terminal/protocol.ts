/** WebSSH v2 wire codec: 8-byte header, big-endian, one frame per WebSocket message. */
import {
  CLOSE_REASON,
  FRAME,
  OPEN_ERRORS,
  SSH_CAPS,
  SSH_DEFAULT_WINDOW,
  SSH_MAX_DATA,
  SSH_MAX_EXT,
  SSH_MAX_FRAME,
  SSH_MAX_OPEN_BYTES,
  SSH_MAX_TOTP_BYTES,
  SSH_MAX_WINDOW,
  SSH_VERSION,
  type OpenError,
  type ReadyInfo,
} from '../../contract/terminal'
import { root } from '../http'

const MAX_OFFSET = 0xffff_ffff_ffff_ffffn
const encoder = new TextEncoder()

export class ProtocolError extends Error {
  override name = 'ProtocolError'
}

export const utf8Length = (text: string): number => encoder.encode(text).byteLength

export function encodeFrame(type: number, body: Uint8Array = new Uint8Array()): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(8 + body.byteLength)
  out[0] = SSH_VERSION
  out[1] = type // flags, reserved, stream_id and ext_len stay zero
  out.set(body, 8)
  return out
}

export interface Frame {
  type: number
  body: Uint8Array
  ignorable: boolean
}

const FIXED_LENGTHS: Record<number, number> = {
  [FRAME.RESIZE]: 4,
  [FRAME.CLOSE]: 1,
  [FRAME.READY]: 121,
  [FRAME.CREDIT]: 4,
  [FRAME.PING]: 0,
  [FRAME.PONG]: 0,
}

export function decodeFrame(data: ArrayBuffer | Uint8Array): Frame {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (raw.byteLength < 8 || raw.byteLength > SSH_MAX_FRAME) throw new ProtocolError('Invalid frame size')
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  if (
    view.getUint8(0) !== SSH_VERSION ||
    (view.getUint8(2) & 0x0f) !== 0 ||
    view.getUint8(3) !== 0 ||
    view.getUint16(4) !== 0
  ) {
    throw new ProtocolError('Invalid frame header')
  }
  const extLength = view.getUint16(6)
  const bodyStart = 8 + extLength
  if (extLength > SSH_MAX_EXT || bodyStart > raw.byteLength) throw new ProtocolError('Invalid extension length')
  for (let pos = 8; pos < bodyStart;) {
    if (bodyStart - pos < 4) throw new ProtocolError('Truncated TLV header')
    const tag = view.getUint16(pos)
    const length = view.getUint16(pos + 2)
    pos += 4
    if (length > bodyStart - pos) throw new ProtocolError('Truncated TLV value')
    if ((tag & 0x8000) !== 0) throw new ProtocolError('Unsupported critical TLV')
    pos += length
  }
  const type = view.getUint8(1)
  const body = raw.subarray(bodyStart)
  const ignorable = (type & 0x80) !== 0
  if (type === FRAME.DATA || ignorable) {
    if (body.byteLength > SSH_MAX_DATA) throw new ProtocolError('Oversized payload')
  } else if (FIXED_LENGTHS[type] !== body.byteLength) {
    throw new ProtocolError('Unsupported type or invalid payload size')
  }
  return { type, body, ignorable }
}

/** The end of replayed and live output must stay representable as the next `output_offset`. */
export function advanceOffset(offset: bigint, size: number | bigint): bigint {
  const next = offset + BigInt(size)
  if (next > MAX_OFFSET) throw new ProtocolError('Output offset overflow')
  return next
}

export function parseReady(body: Uint8Array): ReadyInfo {
  if (body.byteLength !== 121) throw new ProtocolError('Invalid Ready body size')
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  const flags = view.getUint8(0)
  const initialWindow = view.getUint32(5)
  if ((flags & 0x0e) !== 0 || initialWindow < 1 || initialWindow > SSH_MAX_WINDOW) {
    throw new ProtocolError('Invalid Ready flags or window')
  }
  const ascii = (start: number, end: number) => String.fromCharCode(...body.subarray(start, end))
  const sessionId = ascii(9, 41)
  const resumeToken = ascii(41, 105)
  if (!/^[0-9a-f]{32}$/.test(sessionId) || !/^[0-9a-f]{64}$/.test(resumeToken)) {
    throw new ProtocolError('Invalid credentials in Ready')
  }
  const replayOffset = view.getBigUint64(105)
  const replaySize = view.getBigUint64(113)
  advanceOffset(replayOffset, replaySize)
  return {
    reattached: (flags & 0x01) !== 0,
    caps: view.getUint32(1),
    initialWindow,
    sessionId,
    resumeToken,
    replayOffset,
    replaySize,
  }
}

export function encodeData(bytes: Uint8Array) {
  if (bytes.byteLength > SSH_MAX_DATA) throw new ProtocolError('DATA chunk exceeds 65536 bytes')
  return encodeFrame(FRAME.DATA, bytes)
}

const isDimension = (n: number) => Number.isInteger(n) && n >= 1 && n <= 1000
const isWindow = (n: number) => Number.isInteger(n) && n >= 1 && n <= SSH_MAX_WINDOW

export function encodeResize(cols: number, rows: number) {
  if (!isDimension(cols) || !isDimension(rows)) throw new ProtocolError('Invalid terminal dimensions')
  const body = new Uint8Array(4)
  const view = new DataView(body.buffer)
  view.setUint16(0, cols)
  view.setUint16(2, rows)
  return encodeFrame(FRAME.RESIZE, body)
}

export function encodeClose(reason: number) {
  if (!Object.values(CLOSE_REASON).includes(reason as 0)) throw new ProtocolError('Invalid CLOSE reason')
  return encodeFrame(FRAME.CLOSE, new Uint8Array([reason]))
}

export function encodeCredit(delta: number) {
  if (!isWindow(delta)) throw new ProtocolError('Invalid credit delta')
  const body = new Uint8Array(4)
  new DataView(body.buffer).setUint32(0, delta)
  return encodeFrame(FRAME.CREDIT, body)
}

export const encodePing = () => encodeFrame(FRAME.PING)
export const encodePong = () => encodeFrame(FRAME.PONG)

interface OpenBase {
  cols: number
  rows: number
  initialWindow?: number
}
export type OpenRequest = OpenBase &
  (
    | { mode: 'new'; totp: string }
    | { mode: 'token'; sessionId: string; resumeToken: string; outputOffset: bigint }
    | { mode: 'totp'; sessionId: string; totp: string; outputOffset: bigint }
  )

/** Builds the single Open text message. `output_offset` is spliced in as an exact uint64 literal. */
export function buildOpen(request: OpenRequest): string {
  const { cols, rows, initialWindow = SSH_DEFAULT_WINDOW } = request
  if (!isDimension(cols) || !isDimension(rows)) throw new ProtocolError('Invalid terminal dimensions')
  if (!isWindow(initialWindow)) throw new ProtocolError('Invalid initial window')

  const open: Record<string, unknown> = {
    version: SSH_VERSION,
    caps: SSH_CAPS,
    mode: request.mode === 'new' ? 'new' : 'attach',
  }
  if (request.mode !== 'new') {
    if (!/^[0-9a-f]{32}$/.test(request.sessionId)) throw new ProtocolError('Invalid session_id')
    open.session_id = request.sessionId
  }
  if (request.mode === 'token') {
    if (!/^[0-9a-f]{64}$/.test(request.resumeToken)) throw new ProtocolError('Invalid resume_token')
    open.resume_token = request.resumeToken
  } else {
    if (!request.totp || utf8Length(request.totp) > SSH_MAX_TOTP_BYTES) throw new ProtocolError('Invalid totp')
    open.totp = request.totp
  }
  Object.assign(open, { initial_window: initialWindow, cols, rows })

  let text = JSON.stringify(open)
  if (request.mode !== 'new') {
    if (request.outputOffset < 0n || request.outputOffset > MAX_OFFSET)
      throw new ProtocolError('Invalid output_offset')
    text = `${text.slice(0, -1)},"output_offset":${request.outputOffset}}`
  }
  if (utf8Length(text) > SSH_MAX_OPEN_BYTES) throw new ProtocolError('Open message exceeds 8192 bytes')
  return text
}

export function parseOpenError(text: string): OpenError {
  try {
    const value = JSON.parse(text) as { error?: unknown } | null
    const code = OPEN_ERRORS.find((known) => known === value?.error)
    if (code) return code
  } catch {
    /* not JSON */
  }
  return 'unknown'
}

/** `node_id` is encoded exactly once; no query string or subprotocol. */
export function buildSshUrl(nodeId: string, baseHref: string): string {
  if (!nodeId) throw new ProtocolError('nodeId must be non-empty')
  const url = new URL(`${root}/${encodeURIComponent(nodeId)}/ssh`, baseHref)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

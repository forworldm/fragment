/** Pure flow-control bookkeeping for one connection (both directions + replay gate). */
import { SSH_MAX_WINDOW } from '../../contract/terminal'
import { ProtocolError } from './protocol'

/** Output direction. Invariant: available + unconsumed + pending === initial. */
export class ReceiveWindow {
  private readonly initial: number
  private available: number
  private pending = 0

  constructor(initial: number) {
    this.initial = initial
    this.available = initial
  }

  accept(size: number): void {
    if (size > this.available) throw new ProtocolError('Peer exceeded output window')
    this.available -= size
  }

  /** The terminal consumed bytes, so they can be returned as credit. */
  release(size: number): void {
    this.pending += size
  }
  get pendingCredit(): number {
    return this.pending
  }
  get shouldFlush(): boolean {
    return this.pending >= this.initial / 4
  }

  commit(delta: number): void {
    this.pending -= delta
    this.available += delta
  }
}

/** Input direction: bytes wait here until the remote grants credit. */
export class SendQueue {
  private readonly limit: number
  private credit = 0
  private queued = 0
  private chunks: Uint8Array[] = []

  constructor(limit: number) {
    this.limit = limit
  }

  open(initialCredit: number): void {
    this.credit = initialCredit
  }

  grant(delta: number): void {
    if (delta < 1 || this.credit + delta > SSH_MAX_WINDOW) throw new ProtocolError('Invalid CREDIT')
    this.credit += delta
  }

  /** All or nothing: a paste is never silently truncated. */
  push(bytes: Uint8Array): boolean {
    if (this.queued + bytes.byteLength > this.limit) return false
    if (bytes.byteLength === 0) return true
    this.chunks.push(bytes.slice())
    this.queued += bytes.byteLength
    return true
  }

  next(max: number): Uint8Array | null {
    const head = this.chunks[0]
    if (!head || this.credit <= 0) return null
    return head.subarray(0, Math.min(head.byteLength, this.credit, max))
  }

  commit(size: number): void {
    const head = this.chunks[0]
    if (!head) return
    this.credit -= size
    this.queued -= size
    if (size >= head.byteLength) this.chunks.shift()
    else this.chunks[0] = head.subarray(size)
  }

  clear(): void {
    this.chunks = []
    this.queued = 0
  }
}

/** Input unlocks only after every replay byte was received *and* consumed. */
export class ReplayGate {
  private toReceive: bigint
  private toConsume = 0

  constructor(replaySize: bigint) {
    this.toReceive = replaySize
  }

  /** Returns how many of these bytes belong to the replay. */
  receive(size: number): number {
    const part = this.toReceive < BigInt(size) ? Number(this.toReceive) : size
    this.toReceive -= BigInt(part)
    this.toConsume += part
    return part
  }

  consume(part: number): void {
    this.toConsume -= part
  }
  get done(): boolean {
    return this.toReceive === 0n && this.toConsume === 0
  }
}

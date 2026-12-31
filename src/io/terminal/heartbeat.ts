/** Application-level PING/PONG liveness. Timing starts when a probe is actually sent. */
import type { Timers } from '../../contract/terminal'

export interface HeartbeatOptions {
  heartbeatMs: number
  idleTimeoutMs: number
  wakeGraceMs: number
}

export interface HeartbeatHooks {
  /** Returns false when the probe could not be handed to the socket. */
  ping(): boolean
  dead(reason: 'timeout' | 'transport'): void
}

export class Heartbeat {
  private readonly timers: Timers
  private readonly options: HeartbeatOptions
  private readonly hooks: HeartbeatHooks
  private sentAt: number | null = null
  private timer: unknown = null

  constructor(timers: Timers, options: HeartbeatOptions, hooks: HeartbeatHooks) {
    this.timers = timers
    this.options = options
    this.hooks = hooks
  }

  start(): void {
    this.arm(this.options.heartbeatMs, () => this.tick())
  }

  stop(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer)
    this.timer = null
  }

  /** Any valid, non-ignorable frame proves the peer is alive. */
  alive(): void {
    this.sentAt = null
  }

  private arm(ms: number, fn: () => void): void {
    this.stop()
    this.timer = this.timers.setTimeout(fn, ms)
  }

  private tick(): void {
    const { heartbeatMs, idleTimeoutMs, wakeGraceMs } = this.options
    const now = this.timers.now()
    if (this.sentAt === null) {
      if (!this.hooks.ping()) return this.hooks.dead('transport')
      this.sentAt = now
    } else if (now - this.sentAt >= idleTimeoutMs + heartbeatMs) {
      // We woke up late (sleep / throttling): give queued messages one chance first.
      return this.arm(wakeGraceMs, () => {
        if (this.sentAt !== null) return this.hooks.dead('timeout')
        this.start()
      })
    } else if (now - this.sentAt >= idleTimeoutMs) {
      return this.hooks.dead('timeout')
    }
    this.start()
  }
}

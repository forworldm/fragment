import { identity, type Read, type RequestKey, type RecordState, type Kind } from '../contract/bling'
import { history, RequestError } from '../io/http'

interface Job {
  query: RequestKey
  users: number
  controller?: AbortController
  last: number
  result: RecordState<Kind>
}
const waiting = { busy: true }
const minute = 60_000
const lifetime = (q: RequestKey) =>
  q.kind === 'availability' || q.kind === 'traffic/days' || q.hours > 24 ? 5 * minute : minute

// A lease lasts exactly as long as the corresponding chart, card, or scene.
export class Archive {
  private jobs = new Map<string, Job>()
  private listeners = new Set<() => void>()
  private version = 0
  private active = 0
  private enabled = true
  private paused = false
  private pending = false
  private unavailableUntil = 0
  constructor(private request = history) {}
  snapshot = () => this.version
  subscribe = (callback: () => void) => {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }
  private notify() {
    if (this.pending) return
    this.pending = true
    queueMicrotask(() => {
      this.version++
      this.pending = false
      this.listeners.forEach((cb) => cb())
    })
  }
  read: Read = <K extends Kind>(q: RequestKey<K>) =>
    (this.jobs.get(identity(q))?.result ?? waiting) as RecordState<K>
  acquire(list: RequestKey[]) {
    const keys = new Set(list.map(identity))
    for (const query of list) {
      const key = identity(query)
      if (!this.jobs.has(key)) this.jobs.set(key, { query, users: 0, last: 0, result: waiting })
    }
    const leased = [...keys].map((key) => this.jobs.get(key)!)
    for (const job of leased) job.users++
    this.tick()
    return () => {
      for (const job of leased) job.users--
      // Keep shared requests alive across a React effect replacement.
      queueMicrotask(() => this.trim())
    }
  }
  private trim() {
    for (const [key, job] of this.jobs)
      if (job.users <= 0) {
        this.cancel(job)
        if (!job.last || Date.now() - job.last > 300000 || this.jobs.size > 320) this.jobs.delete(key)
      }
  }
  private cancel(job: Job) {
    job.controller?.abort()
    job.controller = undefined
  }
  limitTo(ids: Set<string>) {
    for (const [key, job] of this.jobs)
      if (!ids.has(job.query.id)) {
        this.cancel(job)
        this.jobs.delete(key)
      }
  }
  setVisible(on: boolean) {
    this.enabled = on
    if (!on) this.jobs.forEach((job) => this.cancel(job))
    else this.refresh()
  }
  /** Data-owner suspension survives page visibility changes until usable data returns. */
  setPaused(on: boolean) {
    this.paused = on
    if (on) this.jobs.forEach((job) => this.cancel(job))
    else this.tick()
  }
  refresh(list?: RequestKey[]) {
    const keys = list && new Set(list.map(identity))
    this.unavailableUntil = 0
    this.jobs.forEach((job, k) => {
      if (job.users && (!keys || keys.has(k))) job.last = 0
    })
    this.tick()
  }
  /** Discard identity-specific results without revoking the mounted consumers' leases. */
  clear() {
    for (const job of this.jobs.values()) {
      this.cancel(job)
      job.result = waiting
      job.last = 0
    }
    this.unavailableUntil = 0
    this.notify()
  }
  tick = () => {
    if (!this.enabled || this.paused) return
    const now = Date.now()
    for (const job of this.jobs.values()) {
      if (!job.users || job.controller || now - job.last < lifetime(job.query)) continue
      if (now < this.unavailableUntil) {
        if (job.result.issue?.status !== 503) {
          job.result = { ...job.result, busy: false, issue: { status: 503, code: 'storage_unavailable' } }
          this.notify()
        }
        continue
      }
      if (this.active >= 4) break
      this.active++
      const req = (job.controller = new AbortController())
      job.result = { ...job.result, busy: true }
      this.notify()
      void this.request(job.query, now, req.signal)
        .then((value) => {
          if (!req.signal.aborted) job.result = { value, busy: false }
        })
        .catch((error) => {
          if (req.signal.aborted) return
          const issue = error instanceof RequestError ? error : new RequestError(0, 'network')
          if (issue.status === 503 && issue.code === 'storage_unavailable')
            this.unavailableUntil = Date.now() + minute
          job.result = { busy: false, value: job.result.value, issue }
        })
        .finally(() => {
          this.active--
          if (!req.signal.aborted) {
            job.controller = undefined
            job.last = Date.now()
            this.notify()
          }
          this.tick()
        })
    }
  }
}

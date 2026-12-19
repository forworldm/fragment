import type { Server, RateSample } from '../contract/bling'
import { reach } from '../domain/signal'

// Keep a short, bounded trace of distinct arrivals. A repeat of an unchanged node in a
// full snapshot is not a new observation. The time axis uses receipt time, not a remote clock.
export class Rates {
  private samples = new Map<string, RateSample[]>()
  accept(nodes: Server[], now: number) {
    const present = new Set(nodes.map((n) => n.id))
    for (const key of this.samples.keys()) if (!present.has(key)) this.samples.delete(key)
    for (const n of nodes) {
      const old = this.samples.get(n.id) ?? []
      if (!reach(n) || old.at(-1)?.report === n.client_timestamp) continue
      const point = { received: now, report: n.client_timestamp, rate: n.status.network.traffic.rate }
      this.samples.set(n.id, [...old.slice(-599).filter((p) => now - p.received <= 600000), point])
    }
  }
  read = (id: string): readonly RateSample[] => this.samples.get(id) ?? []
}

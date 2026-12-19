import {
  DAY,
  type History,
  type Kind,
  type Meta,
  type ProbePoint,
  type Reading,
  type ResourcePoint,
  type MiB,
} from '../contract/bling'

export const known = (n: Reading | undefined): n is number => n != null && Number.isFinite(n)
export function mean(values: Reading[]) {
  const ok = values.filter(known)
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null
}
export const extent = (values: Reading[], max = false) => {
  const ok = values.filter(known)
  return ok.length ? (max ? Math.max(...ok) : Math.min(...ok)) : null
}
export function probePeriod(points: ProbePoint[]) {
  return {
    low: extent(points.map((p) => p.min_latency_ms)),
    high: extent(
      points.map((p) => p.max_latency_ms),
      true,
    ),
    average: mean(points.map((p) => p.latency_ms)),
    loss: mean(points.map((p) => p.packet_loss_percent)),
  }
}
export function heartbeat(packet: History<'probes'>) {
  const sorted = packet.data.points
    .map((p) => p.latency_ms)
    .filter(known)
    .sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const rows = new Map(packet.data.points.map((p) => [p.at_ms, p]))
  const { from_ms, to_ms } = packet.meta,
    step = packet.data.interval_seconds! * 1000
  return Array.from({ length: Math.min(1441, Math.ceil((to_ms - from_ms) / step)) }, (_, i) => {
    const at = from_ms + i * step,
      p = rows.get(at),
      v = p?.latency_ms ?? null,
      loss = p?.packet_loss_percent ?? null
    const quality: 'missing' | 'lost' | 'stable' | 'unstable' =
      !known(v) && !known(loss)
        ? 'missing'
        : loss != null && loss >= 5
          ? 'lost'
          : (loss != null && loss > 0.5) || (v != null && v > median * 1.8 && v - median > 15)
            ? 'unstable'
            : v == null
              ? 'missing'
              : 'stable'
    return {
      at,
      quality,
      v,
      loss,
      height: v == null ? 0 : 0.5 + (0.5 * Math.log(Math.min(400, Math.max(10, v)) / 10)) / Math.log(40),
    }
  })
}
export function daySum(records: MiB[]) {
  if (!records.length) return null
  return {
    rx: records.reduce((sum, p) => sum + p.rx_mib, 0),
    tx: records.reduce((sum, p) => sum + p.tx_mib, 0),
  }
}
export function dailyMetrics(points: ResourcePoint[]) {
  function peak(key: 'cpu_percent' | 'memory_percent' | 'network') {
    const values = points.map((p) =>
      key === 'network'
        ? p.tx_bytes_per_second == null || p.rx_bytes_per_second == null
          ? null
          : p.tx_bytes_per_second + p.rx_bytes_per_second
        : p[key],
    )
    const high = extent(values, true)
    return { average: mean(values), high, at: known(high) ? points[values.indexOf(high)].at_ms : null }
  }
  return { cpu: peak('cpu_percent'), ram: peak('memory_percent'), net: peak('network') }
}
export function haloSlots(packets: History<'resources'>[]) {
  const end = Math.max(...packets.map((d) => d.meta.to_ms))
  const cells = Array.from({ length: 96 }, () => [] as number[])
  for (const packet of packets)
    for (const p of packet.data.points) {
      const slot = Math.floor((p.at_ms - end + DAY) / 900000)
      if (cells[slot] && known(p.cpu_percent)) cells[slot].push(p.cpu_percent)
    }
  return cells.map(mean)
}
export function bucketStep<K extends Kind>(packet: History<K>) {
  return (packet.data.interval_seconds ?? 86400) * 1000
}
export type Timed = [number, Reading]
export function runs(values: Timed[], step: number, axis: Meta) {
  const pieces: [number, number][][] = []
  let prev = -Infinity
  for (const [at, v] of values) {
    if (at < axis.from_ms || at >= axis.to_ms) continue
    if (!known(v)) {
      prev = -Infinity
      continue
    }
    if (at - prev > step) pieces.push([])
    pieces.at(-1)!.push([at, v])
    prev = at
  }
  return pieces
}

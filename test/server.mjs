// Protocol fixture for the browser suite only. The built site contains no test server or fallback data.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { WebSocketServer } from 'ws'
import { createRemote } from './support/remote.ts'

const sample = JSON.parse(await readFile(new URL('./sample.json', import.meta.url), 'utf8')).servers[0]
const locations = [
  'Tokyo',
  'Osaka',
  'Singapore',
  'Hong Kong',
  'Seoul',
  'Taipei',
  'Los Angeles',
  'San Jose',
  'Frankfurt',
  'London',
  'Paris',
  'Toronto',
  'Seattle',
  'Chicago',
  'Sydney',
  'Dallas',
]
const regions = ['JP', 'JP', 'SG', 'HK', 'KR', 'TW', 'US', 'US', 'DE', 'GB', 'FR', 'CA', 'US', 'US', 'AU', 'US']
export const targetNames = ['北京电信', '上海移动', 'Cloudflare / SG', '%2F+ A', '新目标']
export function fleet(size = 8) {
  const now = Date.now()
  const servers = Array.from({ length: size }, (_, i) => {
    const n = structuredClone(sample)
    n.id = ['a/b', 'a%2Fb', '__proto__', '+/+', 'node-4'][i] ?? 'node-' + i
    n.metadata.name = locations[i % 16] + ' ' + String(i + 1).padStart(2, '0')
    n.metadata.region = regions[i % 16]
    n.metadata.tags = ['10Gbps<green>', '2T<blue>', 'NVMe']
    if (i > 5) n.metadata.tags.push('group:远程')
    n.client_timestamp = now
    n.host.platform.boot_time = now - (i + 1) * 20 * 86400000
    n.host.cpu.model = 'AMD EPYC 7B13'
    n.host.platform.os = 'Debian 12'
    if (i === 3) n.service_plan.traffic = null
    if (i === 4) n.service_plan.payment = null
    if (i === 1) n.service_plan.payment.currency = 'JPY'
    const { network, resources } = n.status
    network.ip_probe.ipv4.online = i !== 0 && i !== 5
    network.ip_probe.ipv6.online = i !== 5
    network.traffic.rate = { tx: 400000 + i * 129000, rx: 2213021 + i * 230000 }
    resources.cpu.total_pct = [1, 2, 88, 64, 20, 11, 51, 20][i % 8]
    resources.load.push({ period_ms: 111111, value: 0.123 })
    n.status.ping_probes = targetNames.map((target, k) => ({
      ...sample.status.ping_probes[0],
      target,
      ping_count: 10,
      loss_count: k === 0 ? 2 : k === 1 ? 10 : 0,
      latency_sum_ms: k === 1 ? 0 : 200 + k * 110,
      min_latency_ms: k === 1 ? null : 12,
      max_latency_ms: k === 1 ? null : 80,
      latency_variance_ms2: k === 1 ? null : 4,
      timestamp: now,
    }))
    return n
  })
  return { updated: now, servers }
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
const day = 86400000
function history(q, server) {
  const { pathname, searchParams: p } = q
  const [, node_key, kind, extra] = pathname
    .match(/^\/api\/v1\/nodes\/([^/]+)\/history\/(\w+)\/?(.*)$/)
    .map(decodeURIComponent)
  const daily = extra === 'days' || kind === 'availability',
    traffic = kind === 'traffic'
  const days = kind === 'traffic' && extra === 'days'
  const step = daily ? day : traffic ? 180000 : Number(p.get('resolution_s')) * 1000
  const from = +p.get('from_ms'),
    to = +p.get('to_ms')
  const names = [
    'from_ms',
    'to_ms',
    ...(daily || traffic ? [] : ['resolution_s']),
    ...(kind === 'load' ? ['window_ms'] : []),
  ]
  const s = server.frame.servers.find((n) => n.id === node_key)
  if (
    !s ||
    !step ||
    from >= to ||
    !names.every((x) => p.has(x)) ||
    p.size !== names.length ||
    (kind === 'load' && !s.status.resources.load.some((r) => r.period_ms === +p.get('window_ms'))) ||
    (kind === 'probes' && !s.status.ping_probes.some((r) => r.target === extra)) ||
    to - from > day * (days ? 365 : daily ? 90 : traffic ? 3 : step === 60000 ? 1 : 60)
  )
    server.invalid.push(q.href)
  const offset = days ? 28800000 : 0
  const meta = {
    from_ms: Math.floor((from + offset) / step) * step - offset,
    to_ms: (Math.floor((to + offset) / step) + (days ? 1 : 0)) * step - offset,
    generated_at_ms: Date.now(),
  }
  const data = {
    node_key,
    points: [],
    ...(!daily ? { interval_seconds: step / 1000 } : {}),
    ...(kind === 'load' ? { window_ms: +p.get('window_ms') } : {}),
    ...(kind === 'probes' ? { target_name: extra } : {}),
  }
  if (kind === 'probes' && extra === '新目标') return null
  for (let at_ms = meta.from_ms, i = 0; at_ms < meta.to_ms; i++, at_ms += step) {
    if (i === 4 && kind !== 'availability') continue
    const cpu = s?.status.resources.cpu.total_pct ?? 5
    const wave = 5 + 4 * Math.sin(i / 5) + Math.cos(i / 3)
    const date = new Date(at_ms + offset).toISOString().slice(0, 10)
    let point
    if (traffic)
      point = {
        ...(daily ? { day: date } : { at_ms }),
        tx_mib: i % 6 ? 1.25 : 4,
        rx_mib: Math.round(wave * 100) / 100,
      }
    if (kind === 'availability') point = { day: date, online_percent: i === 0 ? null : 99.5 }
    if (kind === 'load') point = { at_ms, load: (wave * Number(p.get('window_ms'))) / 400000 }
    if (kind === 'resources')
      point = {
        at_ms,
        cpu_percent: cpu < 5 || cpu > 80 ? cpu : wave + cpu,
        memory_percent: 40 + wave,
        disk_percent: 60 + wave,
        tx_bytes_per_second: 4400 * wave,
        rx_bytes_per_second: 1200 * (15 - wave),
        processes: 123 + wave,
        threads: 300 + wave * 2,
        ipv4_tcp: 10 + wave,
        ipv6_tcp: 2,
        ipv4_udp: 3,
        ipv6_udp: null,
      }
    if (kind === 'probes') {
      const loss = i % 11 === 2 || extra === '上海移动'
      const v = wave + 20 + targetNames.indexOf(extra) * 10
      point = {
        at_ms,
        latency_ms: loss ? null : v,
        min_latency_ms: loss ? null : v - 5,
        max_latency_ms: loss ? null : v + 10,
        latency_variance_ms2: loss ? null : 4,
        packet_loss_percent: loss ? 100 : 20,
      }
    }
    data.points.push(point)
  }
  return { meta, data }
}

/** `mode` is the login deployment, see AuthMode in support/remote.ts. */
export async function start({ mode = 'none', port = 0 } = {}) {
  const dir = resolve('dist')
  const remote = createRemote({ mode })
  const s = {
    remote,
    frame: fleet(),
    config: { boot_screen: 'off' },
    urls: [],
    commands: [],
    invalid: [],
    sockets: [],
    delay: 20,
    failure: 0,
    noWS: false,
    noData: false,
  }
  const server = createServer(async (req, res) => {
    const q = new URL(req.url, 'http://127.0.0.1'),
      path = q.pathname
    const json = (body, status = 200) => {
      res.writeHead(status, {
        'Content-Type': status === 200 ? 'application/json' : 'application/problem+json',
      })
      res.end(JSON.stringify(body))
    }
    if (await remote.http(req, res)) return
    if (path.startsWith('/api/')) {
      s.urls.push(req.url)
      if (path === '/api/v1/nodes/stats') return json(s.frame)
      if (!path.includes('/history/')) {
        s.invalid.push(req.url)
        return json(null, 404)
      }
      await new Promise((done) => setTimeout(done, s.delay))
      if (res.destroyed) return
      if (s.failure === 403) {
        res.writeHead(403)
        return res.end()
      }
      if (s.failure) return json({ code: 'storage_unavailable' }, s.failure)
      const body = history(q, s)
      if (body && s.noData) body.data.points = []
      return body ? json(body) : json({ code: 'not_found' }, 404)
    }
    if (path === '/observatory/config.json') return json(s.config)
    const file = resolve(dir, path.slice('/observatory/'.length) || 'index.html')
    if (file.startsWith(dir + '/') && path.startsWith('/observatory/')) {
      try {
        const content = await readFile(file)
        res.writeHead(200, { 'Content-Type': mime[extname(file)] })
        res.end(content)
        return
      } catch {}
    }
    res.writeHead(404)
    res.end()
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, raw, head) => {
    if (remote.upgrade(req, raw, head)) return
    s.urls.push(req.url)
    if (s.noWS || req.url !== '/api/v1/nodes/stats') return raw.destroy()
    wss.handleUpgrade(req, raw, head, (ws) => {
      s.sockets.push(ws)
      ws.on('message', (data) => {
        const { command } = JSON.parse(String(data))
        s.commands.push(command)
        ws.paused = command === 'stop'
        if (command === 'start') ws.send(JSON.stringify(s.frame))
      })
      ws.send(JSON.stringify(s.frame))
    })
  })
  await new Promise((done) => server.listen(port, '127.0.0.1', done))
  s.url = `http://127.0.0.1:${server.address().port}/observatory/`
  s.send = () => {
    s.frame.updated = Date.now()
    for (const ws of s.sockets) if (ws.readyState === 1 && !ws.paused) ws.send(JSON.stringify(s.frame))
  }
  s.stop = () => {
    s.sockets.forEach((ws) => ws.terminate())
    wss.close()
    remote.close()
    server.closeAllConnections()
    server.close()
  }
  return s
}

import type { Server } from '../../contract/bling'
import type { Settings } from '../../contract/site'
import { invoice } from '../../domain/billing'
import { type Bid, type Valuation } from '../../domain/ledger'
import { nameOf, reach, groupOf } from '../../domain/signal'
import { regionName } from '../sky/places'
import { day, modeNames, periodNames, bytes, price, money, osShort, parseTags } from '../format'
const W = 1920,
  H = 1080

interface Palette {
  bg: string
  bg2: string
  paper: string
  ink: string
  ink2: string
  ink3: string
  line: string
  blue: string
  cyan: string
  coral: string
  amber: string
  glow: string
  lilac: string
  ice: string
  fd: string
  fm: string
  fc: string
  dark: boolean
}
function palette(): Palette {
  const cs = getComputedStyle(document.documentElement),
    v = (k: string, d: string) => cs.getPropertyValue(k).trim() || d
  return {
    bg: v('--bg', '#f5f5fc'),
    bg2: v('--bg2', '#eeedfc'),
    paper: v('--paper', '#ffffff'),
    ink: v('--ink', '#292a43'),
    ink2: v('--ink2', '#515b76'),
    ink3: v('--ink3', '#68728c'),
    line: v('--line', '#dcddeb'),
    blue: v('--blue', '#6a48f5'),
    cyan: v('--cyan', '#0aa5c8'),
    coral: v('--coral', '#c25269'),
    amber: v('--amber', '#a56d19'),
    glow: v('--glow', 'rgba(106, 72, 245, 0.14)'),
    lilac: v('--nebula-lilac', 'rgba(143, 118, 255, 0.15)'),
    ice: v('--nebula-ice', 'rgba(37, 207, 238, 0.11)'),
    fd: v('--fd', 'sans-serif'),
    fm: v('--fm', 'monospace'),
    fc: v('--fc', 'sans-serif'),
    dark: document.documentElement.dataset.theme === 'dark',
  }
}
function brand(ctx: CanvasRenderingContext2D, x: number, w: number, p: Palette) {
  const g = ctx.createLinearGradient(x, 0, x + w, 0)
  g.addColorStop(0, '#7653ef')
  g.addColorStop(0.55, '#4669eb')
  g.addColorStop(1, p.cyan)
  return g
}
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1)
  return t + '…'
}
function sized(
  ctx: CanvasRenderingContext2D,
  text: string,
  max: number,
  size: number,
  min: number,
  font: (s: number) => string,
) {
  for (let s = size; s >= min; s -= 2) {
    ctx.font = font(s)
    if (ctx.measureText(text).width <= max) return text
  }
  return fit(ctx, text, max)
}

function rule(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, p: Palette, alpha = 1) {
  ctx.fillStyle = p.line
  ctx.globalAlpha = alpha
  ctx.fillRect(x, Math.round(y), w, 1)
  ctx.globalAlpha = 1
}

interface Cell {
  k: string
  v: string
  sub?: string
  tone?: string
}
function cells(
  ctx: CanvasRenderingContext2D,
  list: Cell[],
  x: number,
  y: number,
  w: number,
  p: Palette,
  size = 30,
  weights: number[] = [],
) {
  const wt = list.map((_, i) => weights[i] ?? 1),
    unit = w / wt.reduce((a, b) => a + b, 0)
  let cx = x
  list.forEach((c, i) => {
    const cw = wt[i] * unit,
      pad = i ? 26 : 0,
      room = cw - pad - 18
    if (i) {
      ctx.fillStyle = p.line
      ctx.fillRect(Math.round(cx), y - 26, 1, size + 82)
    }
    ctx.fillStyle = p.ink3
    ctx.font = `500 17px ${p.fc}`
    ctx.fillText(fit(ctx, c.k, room), cx + pad, y)
    ctx.fillStyle = c.tone || p.ink
    ctx.fillText(
      sized(ctx, c.v, room, size, Math.round(size * 0.66), (s) => `500 ${s}px ${p.fd}`),
      cx + pad,
      y + size + 14,
    )
    if (c.sub) {
      ctx.fillStyle = c.tone || p.ink3
      ctx.font = `400 16px ${p.fm}`
      ctx.fillText(fit(ctx, c.sub, room), cx + pad, y + size + 44)
    }
    cx += cw
  })
}

function metaLine(
  ctx: CanvasRenderingContext2D,
  runs: [string, string?][],
  x: number,
  y: number,
  max: number,
  p: Palette,
) {
  ctx.font = `400 20px ${p.fm}`
  const sep = 34
  let cx = x
  runs.forEach(([text, tone], i) => {
    const w = ctx.measureText(text).width + (tone ? 18 : 0)
    if (cx + w > x + max) return (cx = Infinity)
    if (i) {
      ctx.fillStyle = p.ink3
      ctx.globalAlpha = 0.55
      ctx.fillRect(cx - sep / 2 - 1.5, y - 8, 3, 3)
      ctx.globalAlpha = 1
    }
    if (tone) {
      ctx.fillStyle = tone
      ctx.beginPath()
      ctx.arc(cx + 5, y - 7, 5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = tone || p.ink2
    ctx.fillText(text, cx + (tone ? 18 : 0), y)
    cx += w + sep
  })
}

export function drawPoster(
  cv: HTMLCanvasElement,
  n: Server,
  site: Settings,
  input: Bid,
  est: Valuation,
  art: HTMLImageElement | null,
) {
  const ctx = cv.getContext('2d')
  if (!ctx) return
  const p = palette(),
    fd = (s: number, w = 600) => `${w} ${s}px ${p.fd}`,
    fm = (s: number, w = 400) => `${w} ${s}px ${p.fm}`,
    fc = (s: number, w = 400) => `${w} ${s}px ${p.fc}`
  ctx.clearRect(0, 0, W, H)
  ctx.textBaseline = 'alphabetic'

  ctx.fillStyle = p.bg
  ctx.fillRect(0, 0, W, H)
  const wash = ctx.createLinearGradient(0, 0, W, H)
  wash.addColorStop(0, p.lilac)
  wash.addColorStop(1, p.ice)
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, W, H)
  for (const [cx, cy, r, c] of [
    [0.06, 0.08, 820, p.lilac],
    [0.76, 0.34, 760, p.ice],
    [0.76, 0.34, 520, p.ice],
    [0.6, 0.98, 640, p.glow],
  ] as [number, number, number, string][]) {
    const g = ctx.createRadialGradient(cx * W, cy * H, 0, cx * W, cy * H, r)
    g.addColorStop(0, c)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
  ctx.save()
  ctx.strokeStyle = p.line
  ctx.globalAlpha = p.dark ? 0.12 : 0.22
  ctx.beginPath()
  for (let x = 28; x < W; x += 48) (ctx.moveTo(x + 0.5, 28), ctx.lineTo(x + 0.5, H - 28))
  for (let y = 28; y < H; y += 48) (ctx.moveTo(28, y + 0.5), ctx.lineTo(W - 28, y + 0.5))
  ctx.stroke()
  ctx.restore()

  const hx = 1440,
    hy = 360
  ctx.save()
  ctx.beginPath()
  ctx.rect(28, 28, W - 56, H - 56)
  ctx.clip()
  ctx.lineWidth = 1
  ctx.strokeStyle = p.line
  ctx.beginPath()
  ctx.arc(hx, hy, 272, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = p.cyan
  ctx.globalAlpha = 0.5
  ctx.setLineDash([2, 9])
  ctx.beginPath()
  ctx.arc(hx, hy, 352, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.strokeStyle = brand(ctx, hx - 340, 680, p)
  ctx.lineCap = 'butt'
  for (let i = 0; i <= 50; i++) {
    const t = (Math.PI * (140 + i * 3)) / 180,
      long = i % 5 === 0,
      r0 = 292,
      r1 = r0 + (long ? 24 : 11)
    ctx.globalAlpha = 0.25 + 0.5 * Math.sin((i / 50) * Math.PI)
    ctx.lineWidth = long ? 2 : 1.4
    ctx.beginPath()
    ctx.moveTo(hx + Math.cos(t) * r0, hy + Math.sin(t) * r0)
    ctx.lineTo(hx + Math.cos(t) * r1, hy + Math.sin(t) * r1)
    ctx.stroke()
  }
  ctx.restore()

  const PX = 72,
    PY = 72,
    PW = 968,
    PH = H - 144
  ctx.save()
  ctx.shadowColor = p.dark ? 'rgba(0, 0, 0, 0.5)' : 'rgba(70, 56, 160, 0.16)'
  ctx.shadowBlur = 56
  ctx.shadowOffsetY = 18
  ctx.fillStyle = p.paper
  ctx.globalAlpha = p.dark ? 0.8 : 0.88
  ctx.fillRect(PX, PY, PW, PH)
  ctx.restore()
  ctx.strokeStyle = p.line
  ctx.lineWidth = 1
  ctx.strokeRect(PX + 0.5, PY + 0.5, PW - 1, PH - 1)
  ctx.fillStyle = brand(ctx, PX, PW, p)
  ctx.fillRect(PX, PY, PW, 3)

  if (art && art.naturalWidth) {
    const builtIn = art.src.endsWith('char-awake-cutout.webp'),
      sx = builtIn ? Math.round(art.naturalWidth * 0.3) : 0,
      sw = art.naturalWidth - sx,
      sh = art.naturalHeight,
      scale = Math.min((H - 56) / sh, (builtIn ? 1100 : 820) / sw),
      w = Math.round(sw * scale),
      h = Math.round(sh * scale)
    const off = document.createElement('canvas')
    off.width = w
    off.height = h
    const o = off.getContext('2d')
    if (o) {
      o.drawImage(art, sx, 0, sw, sh, 0, 0, w, h)
      const ax = W - 28 - w + (builtIn ? 40 : -60),
        mask = o.createLinearGradient(984 - ax, 0, 1144 - ax, 0)
      mask.addColorStop(0, 'rgba(0,0,0,0)')
      mask.addColorStop(1, 'rgba(0,0,0,1)')
      o.globalCompositeOperation = 'destination-in'
      o.fillStyle = mask
      o.fillRect(0, 0, w, h)
      ctx.save()
      ctx.beginPath()
      ctx.rect(28, 28, W - 56, H - 56)
      ctx.clip()
      ctx.shadowColor = p.dark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(70, 56, 160, 0.14)'
      ctx.shadowBlur = 40
      ctx.drawImage(off, ax, H - 28 - h)
      ctx.restore()
    }
  }

  ctx.save()
  ctx.strokeStyle = brand(ctx, 28, W - 56, p)
  ctx.globalAlpha = p.dark ? 0.55 : 0.45
  ctx.lineWidth = 1.5
  ctx.strokeRect(28.75, 28.75, W - 57.5, H - 57.5)
  ctx.restore()
  ctx.fillStyle = brand(ctx, 28, W - 56, p)
  for (const [x, y, dx, dy] of [
    [28, 28, 1, 1],
    [W - 28, 28, -1, 1],
    [28, H - 28, 1, -1],
    [W - 28, H - 28, -1, -1],
  ]) {
    ctx.fillRect(dx > 0 ? x : x - 48, dy > 0 ? y : y - 4, 48, 4)
    ctx.fillRect(dx > 0 ? x : x - 4, dy > 0 ? y : y - 48, 4, 48)
  }

  const L = 120,
    COL = 860,
    R = L + COL

  ctx.fillStyle = brand(ctx, L, 12, p)
  ctx.fillRect(L, 113, 12, 12)
  ctx.fillStyle = p.ink2
  ctx.font = fm(19, 500)
  ctx.fillText(fit(ctx, site.site, COL - 300), L + 26, 125)
  ctx.textAlign = 'right'
  ctx.fillStyle = p.ink3
  ctx.font = fm(18)
  ctx.fillText('估算日 ' + day(input.at), R, 125)
  ctx.textAlign = 'left'

  ctx.fillStyle = p.blue
  ctx.font = fc(21, 500)
  ctx.fillText('剩余价值估算', L, 198)
  const kw = ctx.measureText('剩余价值估算').width
  ctx.fillStyle = p.ink3
  ctx.font = fm(15)
  ctx.fillText('VALUATION  ·  SERVER PROFILE', L + kw + 18, 197)
  ctx.fillStyle = p.ink
  ctx.fillText(
    sized(ctx, nameOf(n), COL, 78, 46, (s) => fd(s, 600)),
    L,
    278,
  )
  const code = n.metadata.region || '--',
    place = code === '--' ? '' : regionName(code),
    on = reach(n)
  const runs: [string, string?][] = [
    ...(place ? [[`${code} ${place}`] as [string]] : []),
    ...(groupOf(n) && groupOf(n) !== place ? [[groupOf(n)] as [string]] : []),
    ...(osShort(n.host.platform.os) ? [[osShort(n.host.platform.os)] as [string]] : []),
    [on !== null ? (on ? '在线' : '离线') : '未连接', on !== null ? (on ? p.cyan : p.coral) : p.ink3],
    ...parseTags(n.metadata.tags)
      .slice(0, 2)
      .map((t) => [t.text] as [string]),
  ]
  metaLine(ctx, runs, L, 326, COL, p)

  rule(ctx, L, 362, COL, p)
  const cores = n.host.cpu.logical_cores ? n.host.cpu.logical_cores + ' 核' : '--'
  cells(
    ctx,
    [
      {
        k: 'CPU',
        v: cores,
        sub: [n.host.cpu.model, n.host.platform.virtualization].filter(Boolean).join(' · '),
      },
      {
        k: '内存',
        v: n.host.memory.total_bytes ? bytes(n.host.memory.total_bytes) : '--',
        sub: n.host.swap.total_bytes ? '交换 ' + bytes(n.host.swap.total_bytes) : '',
      },
      {
        k: '磁盘',
        v: n.host.disk.total_bytes ? bytes(n.host.disk.total_bytes) : '--',
        sub: n.host.platform.kernel || '',
      },
      {
        k: '流量',
        v: n.service_plan.traffic ? bytes(n.service_plan.traffic.limit_bytes, 0) : '未设置',
        sub: n.service_plan.traffic ? modeNames[n.service_plan.traffic.accounting_mode] || '' : '',
      },
    ],
    L,
    402,
    COL,
    p,
  )
  rule(ctx, L, 508, COL, p)

  const plan = n.service_plan.payment,
    cur = plan?.currency ?? '',
    term = invoice(n),
    monthly = term.monthly,
    expiry = term.term ? new Date(term.term.end) : null
  ctx.fillStyle = p.ink2
  ctx.font = fc(21, 500)
  ctx.fillText('剩余价值', L, 556)
  if (est.r && est.value != null) {
    const r = est.r
    ctx.textAlign = 'right'
    ctx.fillStyle = p.ink3
    ctx.font = fm(18)
    ctx.fillText(`剩余 ${r.days} 天 / 周期 ${r.cycleDays} 天`, R, 556)
    ctx.textAlign = 'left'

    const num = est.value.toFixed(2),
      full = est.shown + ' ' + num,
      at = full.lastIndexOf(num),
      pre = full.slice(0, at).trim(),
      post = full.slice(at + num.length).trim()
    ctx.font = fd(40, 500)
    const pw = pre ? ctx.measureText(pre).width + 14 : 0
    const big = sized(ctx, num, COL - pw - 40, 136, 64, (s) => fd(s, 600))
    const nw = ctx.measureText(big).width
    ctx.fillStyle = brand(ctx, L + pw, nw, p)
    ctx.fillText(big, L + pw, 678)
    ctx.fillStyle = p.ink2
    ctx.font = fd(40, 500)
    if (pre) ctx.fillText(pre, L, 678)
    if (post) ctx.fillText(post, L + pw + nw + 12, 678)

    const share = Math.max(0, Math.min(1, r.days / r.cycleDays))
    ctx.fillStyle = p.line
    ctx.fillRect(L, 706, COL, 4)
    ctx.fillStyle = brand(ctx, L, COL, p)
    ctx.fillRect(L, 706, Math.max(4, Math.round(COL * share)), 4)
    ctx.fillStyle = p.ink3
    ctx.font = fm(16)
    ctx.fillText(`今天 ${day(input.at)}`, L, 740)
    ctx.textAlign = 'right'
    ctx.fillText(`到期 ${day(r.expiry)}`, R, 740)
    ctx.textAlign = 'left'

    ctx.fillStyle = p.ink2
    ctx.font = fm(19)
    ctx.fillText(
      fit(
        ctx,
        `${price(r.currency, r.price)} × ${r.days} ÷ ${r.cycleDays} = ${money(r.currency, r.amount)}` +
          (input.rate != null && input.rate > 0 ? `   按 1 ${r.currency} = ${input.rate} ${est.shown}` : ''),
        COL,
      ),
      L,
      782,
    )
  } else {
    ctx.fillStyle = p.ink2
    ctx.fillText(
      sized(ctx, est.why, COL, 44, 28, (s) => fc(s, 500)),
      L,
      660,
    )
    ctx.fillStyle = p.line
    ctx.fillRect(L, 706, COL, 4)
    ctx.fillStyle = p.ink3
    ctx.font = fc(18)
    ctx.fillText(
      fit(ctx, '只有按周期付费、还没到期的节点才折算剩余价值：价格 × 剩余天数 ÷ 周期天数', COL),
      L,
      748,
    )
  }

  rule(ctx, L, 816, COL, p)
  const terms: Cell[] = [
    { k: '续费价格', v: plan ? price(cur, plan.price) : '未填写' },
    {
      k: '计费周期',
      v: plan ? periodNames[plan.cycle.period] : '未填写',
      sub:
        plan && term.term?.start != null
          ? `${(term.term.end - term.term.start) / 86400000} 天${plan.auto_renew ? ' · 自动续费' : ''}`
          : '',
    },
    { k: '月均', v: monthly != null ? money(cur, monthly) : '--' },
  ]
  if (est.premium != null && input.ask != null)
    terms.push({
      k: '出价',
      v: money(est.shown, input.ask),
      sub:
        '溢价 ' +
        (est.premium > 0 ? '+' : '') +
        money(est.shown, est.premium) +
        (est.premiumPct != null
          ? ` · ${est.premiumPct >= 0 ? '+' : '−'}${Math.abs(est.premiumPct).toFixed(1)}%`
          : ''),
      tone: est.premium > 0 ? p.amber : p.cyan,
    })
  else terms.push({ k: '到期', v: expiry ? day(expiry) : '--' })
  cells(ctx, terms, L, 858, COL, p, 26, terms[3].k === '出价' ? [1, 1, 0.9, 1.4] : [])

  ctx.fillStyle = p.ink3
  ctx.font = fm(15)
  ctx.globalAlpha = 0.9
  ctx.fillText(
    fit(
      ctx,
      `剩余价值 = 价格 × 剩余天数 ÷ 周期天数 · 按日历日计 · 仅供参考 · NanoMuse ${day(new Date())}`,
      COL,
    ),
    L,
    970,
  )
  ctx.globalAlpha = 1
}

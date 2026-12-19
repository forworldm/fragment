import { query, type Server, type Read } from '../contract/bling'
import { type Settings, detailLink } from '../contract/site'
import { nameOf, reach, total } from '../domain/signal'
import { heartbeat, probePeriod, known } from '../domain/timeline'
import { useHistory } from '../state/history'
import { ms, pct, speed, statusName } from '../art/format'
import { regionName } from '../art/sky/places'
import { WMAP_LAND } from '../art/sky/geo'
import {
  arcApex,
  arcPath,
  approxWidth,
  fitView,
  toScreen,
  clusterLabels,
  type Rect,
  type Point,
} from '../art/sky/camera'
import { place, targetPoint } from '../art/sky/locate'
import { Viewport } from '../ui/Viewport'
import { Dot, Heading, Loading } from '../ui/Common'
import { Tile } from '../ui/Summary'
import { useTip } from '../ui/Floating'

const names = { offline: '离线', lost: '丢包', unstable: '波动', stable: '稳定', missing: '暂无样本' }
function link(n: Server, target: string, s: Settings, read: Read) {
  const state = read(query(n.id, 'probes', 1, target)),
    packet = state.value
  const quality = packet
    ? heartbeat(packet)
        .map((c) => c.quality)
        .filter((k) => k !== 'missing')
    : []
  const q: keyof typeof names =
    reach(n) === false
      ? 'offline'
      : !quality.length
        ? 'missing'
        : quality.slice(-3).every((k) => k === 'lost')
          ? 'lost'
          : quality.every((k) => k === 'stable')
            ? 'stable'
            : 'unstable'
  return {
    q,
    target,
    state,
    to: targetPoint(target, s.target_coords),
    ...probePeriod(packet?.data.points ?? []),
  }
}
type Entry = { n: Server; code: string; base: Point | null; signals: ReturnType<typeof link>[] }
const median = (entries: Entry[]) => {
  const all = entries
    .filter((e) => reach(e.n))
    .flatMap((e) => e.signals.map((s) => s.average))
    .filter(known)
    .sort((a, b) => a - b)
  return all.length ? (all[Math.floor(all.length / 2)] + all[Math.floor((all.length - 1) / 2)]) / 2 : null
}
function Regions({ regions, signals }: { regions: Map<string, Entry[]>; signals: boolean }) {
  return (
    <section className="card sm-side">
      <header className="sm-side-h">
        <h2>
          地区<em id="mapListN">{regions.size}</em>
        </h2>
        <span>{signals ? '延迟中位 · ' : ''}实时下行</span>
      </header>
      <div className="sm-regions" id="mapList">
        {[...regions].map(([code, items]) => {
          const online = items.filter((e) => reach(e.n)),
            rate = total(online.map((e) => e.n.status.network.traffic.rate.rx))
          const qualities = items.flatMap((e) => e.signals.map((s) => s.q))
          const q =
            (['lost', 'unstable', 'stable', 'missing', 'offline'] as const).find((v) =>
              qualities.includes(v),
            ) ?? 'missing'
          return (
            <article
              className={'sm-region ' + (items.length === 1 && nameOf(items[0].n).length < 13 ? 'one' : '')}
              key={code}
            >
              <div className="sm-region-head">
                <span className="ledger-code">{code}</span>
                <b>{regionName(code)}</b>
                <em>
                  {online.length} / {items.length} 在线
                </em>
              </div>
              <ul>
                {items.map(({ n }) => (
                  <li key={n.id}>
                    <a href={detailLink(n.id)}>
                      <Dot node={n} />
                      {nameOf(n)}
                    </a>
                  </li>
                ))}
              </ul>
              <div className="sm-region-foot">
                {signals && (
                  <>
                    <span className={'sm-q q-' + q} title={names[q]} />
                    <b className="num">{ms(median(online))}</b>
                  </>
                )}
                <span className="sm-down num">↓ {speed(rate)}</span>
              </div>
            </article>
          )
        })}
        {!regions.size && <p className="sm-empty">暂无地区</p>}
      </div>
    </section>
  )
}
export default function World({
  nodes,
  settings: s,
  targets,
}: {
  nodes: Server[]
  settings: Settings
  targets?: Set<string>
}) {
  const groups = new Map<string, Entry[]>(),
    positions = new Map<string, number>()
  const selected = (n: Server) =>
    n.status.ping_probes.filter((p) => p.target && (!targets || targets.has(p.target)))
  const requests = nodes.flatMap((n) => selected(n).map((p) => query(n.id, 'probes', 1, p.target)))
  const { read } = useHistory(requests),
    { bind, tip } = useTip()
  const entries = nodes.map((n) => {
    const code = n.metadata.region || '--',
      e = {
        n,
        code,
        base: place(n, s.node_coords, positions),
        signals: selected(n).map((p) => link(n, p.target, s, read)),
      }
    if (!groups.has(code)) groups.set(code, [])
    groups.get(code)!.push(e)
    return e
  })
  const placed = entries.filter((e): e is Entry & { base: Point } => !!e.base)
  const stars = new Map<string, Point>()
  const arcs = placed.flatMap(({ n, base, signals }) =>
    signals.flatMap((l) => {
      if (!l.to) return []
      stars.set(l.target, l.to)
      return [{ ...l, base, to: l.to, id: n.id }]
    }),
  )
  const auto = fitView([
    ...placed.map((e) => e.base),
    ...stars.values(),
    ...arcs.map((a) => arcApex(a.base, a.to)),
  ])
  const offline = nodes.filter((n) => reach(n) === false),
    online = nodes.filter((n) => reach(n)),
    pending = requests.some((q) => read(q).busy && !read(q).value)
  function paint(width: number, view: Rect) {
    const screen = (p: Point) => toScreen(p, view, width),
      k = width / view.w,
      height = k * view.h
    const spots = [...stars].map(([target, p]) => ({ target, ...screen(p) }))
    const avoid = spots.map((v) => ({ x: v.x - 8, y: v.y - 8, w: 20 + approxWidth(v.target), h: 16 }))
    const labels =
      width < 560
        ? []
        : clusterLabels(
            placed
              .map(({ base, code, n }) => ({ id: n.id, code, name: nameOf(n), ...screen(base) }))
              .filter((p) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height),
            {
              avoid,
              bounds: { x: 2, y: 2, w: width - 4, h: height - 4 },
              radius: Math.max(30, Math.min(48, width / 40)),
            },
          )
    return (
      <svg
        className="sm-svg"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="group"
        aria-label={`节点星图：${placed.length} 个节点`}
      >
        <defs>
          <linearGradient
            id="smLand"
            gradientUnits="userSpaceOnUse"
            x1={view.x}
            y1={view.y}
            x2={view.x + view.w}
            y2={view.y + view.h}
          >
            <stop offset="0" className="sm-land-a" />
            <stop offset="0.55" className="sm-land-b" />
            <stop offset="1" className="sm-land-c" />
          </linearGradient>
        </defs>
        <g transform={`translate(${-view.x * k} ${-view.y * k}) scale(${k})`}>
          <path className="sm-land" d={WMAP_LAND} fill="url(#smLand)" />
        </g>
        {arcs.map((a) => (
          <path
            key={JSON.stringify([a.id, a.target])}
            className={'sm-arc q-' + a.q}
            data-u={a.id}
            d={arcPath(screen(a.base), screen(a.to))}
          />
        ))}
        {placed.map(({ n, base, signals }) => {
          const { x, y } = screen(base),
            on = reach(n),
            state = statusName(on)
          const content = (
            <>
              <b>
                {nameOf(n)} <span className={'sm-tip-state ' + (!on ? 'off' : '')}>{state}</span>
              </b>
              <small>
                {n.metadata.region} · CPU {pct(n.status.resources.cpu.total_pct)} · ↓{' '}
                {speed(n.status.network.traffic.rate.rx)}
              </small>
              {!!signals.length && (
                <>
                  <ul>
                    {signals.map((l) => (
                      <li key={l.target}>
                        <span className={'sm-tip-q q-' + l.q}>{l.target}</span>
                        <em>{ms(l.average)}</em>
                        <i>{pct(l.loss, 2)}</i>
                      </li>
                    ))}
                  </ul>
                  <small>最近 1 小时 · 延迟与丢包率桶均值</small>
                </>
              )}
            </>
          )
          return (
            <a
              key={n.id}
              className={'sm-node ' + (on == null ? 'unknown' : on ? '' : 'off')}
              href={detailLink(n.id, true)}
              data-u={n.id}
              aria-label={nameOf(n) + ' · ' + state}
              {...bind(content)}
            >
              {on && <circle className="sm-halo" cx={x} cy={y} r={8} />}
              <circle className="sm-hit" cx={x} cy={y} r={10} />
              <circle className="sm-dot" cx={x} cy={y} r={3.6} />
            </a>
          )
        })}
        {spots.map(({ target, x, y }) => (
          <g key={target} style={{ pointerEvents: 'none' }}>
            <path className="sm-target" d={`M${x} ${y - 6}l6 6 -6 6 -6 -6Z`} />
            {width >= 560 && (
              <text className="sm-target-label" x={x + 10} y={y + 3.5}>
                {target}
              </text>
            )}
          </g>
        ))}
        {labels
          .filter((l) => !l.hidden)
          .map((l, i) => (
            <text key={i} className="sm-label" x={l.x} y={l.y + l.h - 3.5}>
              {l.text.slice(0, l.text.lastIndexOf(' '))} <tspan className="sm-label-n">{l.count}</tspan>
            </text>
          ))}
      </svg>
    )
  }
  return (
    <section className="page on" id="pg-worldmap">
      <Heading en="CONSTELLATION" sub="节点分布">
        星图
      </Heading>
      <div className="tiles ml-tiles" id="mapTiles">
        <Tile
          title="地区"
          value={groups.size}
          caption={`REGIONS · ${placed.length} 个已定位 · ${nodes.length - placed.length} 个无坐标`}
        />
        <Tile
          title="在线"
          value={
            <>
              {online.length}
              <small>/ {nodes.length}</small>
            </>
          }
          caption="ONLINE"
        />
        <Tile
          title="拨测延迟 · 中位"
          value={pending ? <Loading /> : ms(median(entries))}
          caption="在线节点 · 最近 1 小时线路桶均值"
        />
        <Tile title="离线" value={offline.length} caption={offline.map(nameOf).join(' · ') || 'OFFLINE'} />
      </div>
      <div className="sm-row">
        <section className="card sm-panel">
          <header className="sm-head">
            <div>
              <h2 id="mapTitle">{arcs.length ? '回声星图' : '节点星图'}</h2>
              <span id="mapCaption">
                自动缩放到有节点的区域，可放大缩小、拖动{arcs.length ? ' · 弧线表示最近 1 小时回声' : ''}
              </span>
            </div>
            <ul className="sm-key">
              {arcs.length > 0 ? (
                (['stable', 'unstable', 'lost', 'offline'] as const).map((q) => (
                  <li key={q}>
                    <i className={'sm-key-line q-' + q} />
                    {names[q]}
                  </li>
                ))
              ) : (
                <>
                  <li>
                    <i className="sm-key-dot" />
                    在线
                  </li>
                  <li>
                    <i className="sm-key-dot off" />
                    离线
                  </li>
                </>
              )}
            </ul>
          </header>
          <Viewport auto={auto} empty={!placed.length} draw={paint} />
        </section>
        <Regions regions={groups} signals={!!requests.length} />
      </div>
      {tip}
    </section>
  )
}

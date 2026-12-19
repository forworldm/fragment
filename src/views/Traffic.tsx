import { useState, type CSSProperties } from 'react'
import { query, type Server, type Read, type History, type Reading } from '../contract/bling'
import { detailLink, type Limits } from '../contract/site'
import { overview, total, compare, groupOf, matches, nameOf, reach } from '../domain/signal'
import { both, quota } from '../domain/billing'
import { dailyMetrics, daySum, known, bucketStep } from '../domain/timeline'
import { bytes, pct, speed, time, num, problem, modeNames, pad } from '../art/format'
import type { Trace } from '../art/plot'
import { useHistory } from '../state/history'
import { Graph } from '../ui/Plot'
import { Tile } from '../ui/Summary'
import { Heading, Loading, Periods, RowLink, Thin } from '../ui/Common'

function trend(packets: History<'resources'>[]) {
  if (!packets.length) return null
  const latest = packets.sort((a, b) => b.meta.generated_at_ms - a.meta.generated_at_ms)[0]
  const axis = { meta: latest.meta, step: bucketStep(latest) }
  const lines: Trace[] = (['tx_bytes_per_second', 'rx_bytes_per_second'] as const).map((key, i) => {
    const buckets = new Map<number, Reading[]>()
    for (const frame of packets)
      for (const p of frame.data.points) {
        if (!buckets.has(p.at_ms)) buckets.set(p.at_ms, [])
        buckets.get(p.at_ms)!.push(p[key])
      }
    return {
      label: i ? '↓ 下载' : '↑ 上传',
      color: i ? 'cyan' : 'blue',
      points: [...buckets]
        .sort((a, b) => a[0] - b[0])
        .map(([t, values]) => [t, values.length === packets.length ? total(values) : null]),
    }
  })
  return { axis, lines }
}
function summary(n: Server, read: Read) {
  const volume = read(query(n.id, 'traffic', 24)),
    day = read(query(n.id, 'resources', 24))
  const used = daySum(volume.value?.data.points ?? []),
    stats = dailyMetrics(day.value?.data.points ?? [])
  const t = n.status.network.traffic,
    plan = quota(n),
    on = reach(n)
  const values = [
    t.total.tx,
    t.total.rx,
    used?.tx ?? null,
    used?.rx ?? null,
    on ? t.rate.tx : null,
    on ? t.rate.rx : null,
  ]
  return {
    n,
    plan,
    day,
    volume,
    stats,
    used,
    values,
    scores: {
      usage: plan.ratio,
      day: used && used.tx + used.rx,
      total: both(t.total),
      live: on ? both(t.rate) : null,
    },
  }
}
type Row = ReturnType<typeof summary>
const sorts = { usage: '配额用量优先', day: '24 小时用量优先', total: '累计流量优先', live: '实时吞吐优先' }
const columns = ['累计上传', '累计下载', '24h 上传', '24h 下载', '实时上行', '实时下行']
function Ranking({ rows, kind, limit }: { rows: Row[]; kind: 'cpu' | 'ram' | 'net'; limit: number }) {
  const score = (row: Row) => (kind === 'net' ? row.scores.day : row.stats[kind].average)
  const top = rows
      .filter((v) => known(score(v)))
      .sort((a, b) => compare(score(a), score(b)))
      .slice(0, 5),
    net = kind === 'net'
  const max = net && top.length ? score(top[0]) || 1 : 100
  const states = rows.map((r) => (net ? r.volume : r.day))
  return (
    <div className={'day-col ' + (net ? 'day-usage' : '')}>
      <h3>
        {net ? '流量消耗' : kind === 'cpu' ? '平均 CPU' : '平均内存'}
        <em>{net ? 'TOP 5' : '24H AVG'}</em>
      </h3>
      <ol className="day-list" id={net ? 'dayUsage' : kind === 'cpu' ? 'dayCpu' : 'dayMem'}>
        {top.map((v, i) => {
          const { at, high } = v.stats[kind],
            value = score(v)!
          return (
            <li key={v.n.id}>
              <span className="day-rank">{pad(i + 1)}</span>
              <div className="day-row">
                <div className="day-line">
                  <a href={detailLink(v.n.id)}>{nameOf(v.n)}</a>
                  <b className="num">
                    {net && v.used ? (
                      <>
                        <i className="up">↑</i> {bytes(v.used.tx * 1048576)}
                        <em>
                          <i className="down">↓</i> {bytes(v.used.rx * 1048576)}
                        </em>
                      </>
                    ) : (
                      pct(value)
                    )}
                  </b>
                </div>
                <i
                  className={
                    'day-bar ' + (net ? 'split' : value >= limit ? 'h' : value >= limit * 0.75 ? 'w' : '')
                  }
                  style={{ width: Math.min(100, (100 * value) / max) + '%' }}
                >
                  {net && v.used && <i style={{ width: (value ? (100 * v.used.tx) / value : 0) + '%' }} />}
                </i>
                <div className="day-peak">
                  峰值 {net ? speed(high) : pct(high)} · {at == null ? '--' : time(at).slice(5, 16)}
                </div>
              </div>
            </li>
          )
        })}
        {!top.length && (
          <li className="day-wait">
            {states.some((s) => s.busy) ? <Loading /> : problem(states.find((s) => s.issue)?.issue)}
          </li>
        )}
      </ol>
    </div>
  )
}
const cellValue = (v: Reading, i: number) =>
  i < 2 ? bytes(v) : i < 4 ? (v == null ? '--' : bytes(v * 1048576)) : speed(v)
function Table({ rows }: { rows: Row[] }) {
  const max = columns.map((_, i) => Math.max(0, ...rows.map((r) => r.values[i] ?? 0)))
  return (
    <table className="mx trt">
      <thead>
        <tr>
          <th>节点</th>
          <th>
            配额<span className="trt-wide">用量</span>
          </th>
          {columns.map((label, i) => (
            <th className={'r trt-wide ' + (i % 2 ? '' : 'gl')} key={i}>
              <i className={i % 2 ? 'd' : 'u'}>{i % 2 ? '↓' : '↑'}</i> {label}
            </th>
          ))}
          <th className="r trt-narrow">24h</th>
          <th className="r trt-narrow">实时</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ n, plan, values, volume }) => (
          <RowLink key={n.id} node={n}>
            <td
              className="trt-q"
              title={
                plan.limit
                  ? `${modeNames[plan.mode]} · 剩余 ${bytes(plan.remaining)}`
                  : '自然月收发 ' + bytes(plan.used)
              }
            >
              {plan.limit ? (
                <>
                  <Thin value={plan.ratio} warn={75} />
                  <span className="trt-qv">
                    <span className="trt-wide">
                      {bytes(plan.used)} <small>/ {bytes(plan.limit)}</small> ·{' '}
                    </span>
                    {pct(plan.ratio, 0)}
                  </span>
                </>
              ) : (
                <span className="trt-none">{n.service_plan.traffic ? '周期未知' : '未设配额'}</span>
              )}
            </td>
            {values.map((v, i) => (
              <td
                key={i}
                className={`r trt-wide ${i % 2 ? 'hx-dn' : 'gl'} ${i >= 4 ? 'trt-live' : ''} ${known(v) && max[i] ? 'hx-db' : ''}`}
                style={{ '--v': (v ?? 0) / (max[i] || 1) } as CSSProperties}
                title={i === 2 || i === 3 ? num(v, 2, ' MiB') : undefined}
              >
                {i >= 2 && i < 4 && !volume.value && volume.busy ? <Loading /> : cellValue(v, i)}
              </td>
            ))}
            {[2, 4].map((i) => (
              <td key={i} className={'r trt-narrow trt-pair ' + (i === 4 ? 'trt-live' : '')}>
                {i === 2 && volume.busy && !volume.value ? (
                  <Loading />
                ) : (
                  <>
                    <span>
                      <i className="u">↑</i>
                      {cellValue(values[i], i)}
                    </span>
                    <span>
                      <i className="d">↓</i>
                      {cellValue(values[i + 1], i + 1)}
                    </span>
                  </>
                )}
              </td>
            ))}
          </RowLink>
        ))}
      </tbody>
    </table>
  )
}
export default function Traffic({ nodes, limits }: { nodes: Server[]; limits: Limits }) {
  const [search, searchFor] = useState(''),
    [group, choose] = useState(''),
    [sort, order] = useState<keyof typeof sorts>('usage'),
    [hours, pick] = useState(24)
  const groups = [...new Set(nodes.map(groupOf).filter(Boolean))]
  const list = nodes.filter((n) => matches(n, search) && (!groups.includes(group) || group === groupOf(n)))
  const { read } = useHistory(
    list.flatMap((n) => [
      query(n.id, 'resources', hours),
      query(n.id, 'traffic', 24),
      query(n.id, 'resources', 24),
    ]),
  )
  const summaryData = overview(list),
    states = list.map((n) => read(query(n.id, 'resources', hours)))
  const rows = list.map((n) => summary(n, read)).sort((a, b) => compare(a.scores[sort], b.scores[sort]))
  const data = trend(states.flatMap((s) => (s.value ? [s.value] : []))),
    busy = states.some((s) => s.busy && !s.value)
  const dayBusy = rows.some((v) => (v.volume.busy && !v.volume.value) || (v.day.busy && !v.day.value))
  const usable = rows.flatMap((v) => (v.used ? [v.used] : [])),
    mb = (key: 'tx' | 'rx') => bytes(usable.reduce((a, r) => a + r[key], 0) * 1048576)
  const success = states.filter((s) => s.value).length
  const over = summaryData.total
  return (
    <section id="pg-traffic" className="page on">
      <Heading en="TRAFFIC" sub="配额 · 吞吐趋势 · 24 小时排行">
        流量
      </Heading>
      <div className="tiles" id="trafficTiles">
        <Tile title="累计上传" value={bytes(over.tx)} caption="TX · 节点累计计数" />
        <Tile title="累计下载" value={bytes(over.rx)} caption="RX · 节点累计计数" />
        <Tile
          title="累计双向"
          value={bytes(both(over))}
          caption={`${rows.filter((r) => known(r.scores.total)).length} / ${rows.length} 台有流量数据`}
        />
        <Tile title="实时吞吐" value={speed(both(summaryData.rate))} caption="仅在线节点 · 上下行合计" />
      </div>
      <div className="traffic-row">
        <div className="traffic-history card traffic-panel">
          <div className="traffic-heading">
            <h2>吞吐趋势</h2>
            <Periods id="trafficHours" choices={[1, 3, 6, 12, 24, 72, 168]} hours={hours} onPick={pick} />
          </div>
          <div className="legend">
            <span>
              <i style={{ background: 'var(--blue)' }} />↑ 上传
            </span>
            <span>
              <i style={{ background: 'var(--cyan)' }} />↓ 下载
            </span>
          </div>
          <p className="traffic-history-meta">
            {success} / {list.length} 台 · 同时段速率合计
          </p>
          {busy ? (
            <Loading large />
          ) : data && data.lines.some((l) => l.points.some((p) => known(p[1]))) ? (
            <Graph name="吞吐趋势" unit="bytes" id="trafficChart" {...data} />
          ) : (
            <div className="cv loading">{problem(states.find((r) => r.issue)?.issue)}</div>
          )}
        </div>
        <section className="card traffic-panel traffic-day">
          <div className="traffic-heading">
            <h2>最近 24 小时</h2>
            <span className="day-sum num" id="daySum">
              {dayBusy ? (
                <Loading />
              ) : (
                usable.length > 0 && (
                  <>
                    <small>
                      {usable.length === rows.length ? '全部节点合计' : `有记录的 ${usable.length} 台`}
                    </small>
                    ↑ {mb('tx')} ↓ {mb('rx')}
                  </>
                )
              )}
            </span>
          </div>
          <p className="traffic-history-meta">已记录流量 · 资源取有效分钟桶均值和峰值</p>
          <div className="day-grid">
            <Ranking kind="net" rows={rows} limit={0} />
            <Ranking kind="cpu" rows={rows} limit={limits.cpu} />
            <Ranking kind="ram" rows={rows} limit={limits.ram} />
          </div>
        </section>
      </div>
      <div className="sec traffic-sec">
        <div className="sec-h">
          <div className="sec-t">
            <h2 className="zh">节点明细</h2>
            <span className="en">NODES</span>
          </div>
          <div className="traffic-toolbar">
            <input
              id="trafficSearch"
              className="search"
              placeholder="搜索节点"
              aria-label="搜索流量节点"
              value={search}
              onChange={(e) => searchFor(e.target.value)}
            />
            <select
              id="trafficGroup"
              aria-label="流量节点分组"
              value={group}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">全部分组</option>
              {groups.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select
              id="trafficSort"
              aria-label="流量排序"
              value={sort}
              onChange={(e) => order(e.target.value as keyof typeof sorts)}
            >
              {Object.entries(sorts).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="usage-note">累计按节点最近上报计数 · 离线节点保留上次读数</p>
        <div className="tbl-wrap traffic-table" id="trafficNodes">
          {rows.length ? <Table rows={rows} /> : <div className="empty">没有匹配的节点</div>}
        </div>
      </div>
    </section>
  )
}

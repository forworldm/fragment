import { query, type Server, type Read, type Reading, type RateSample } from '../contract/bling'
import { type Settings, detailLink, type Layout, limits } from '../contract/site'
import { invoice, quota, sum } from '../domain/billing'
import { groupOf, reach, stack, stats, uptime, percent, probes, nameOf } from '../domain/signal'
import {
  bytes,
  clock,
  due,
  modeNames,
  ms,
  num,
  osShort,
  pad,
  pct,
  periodNames,
  price,
  runtime,
  speed,
  statusName,
  time,
  utc,
  windowLabel,
} from '../art/format'
import { MOOD_LABEL, moodOf } from '../theatre/behavior'
import { characterOf, seedOf } from '../theatre/cast'
import { Dot, Face, Tags, Thin, Value, clamp } from './Common'
import { Spark, PingRow, LiveRate } from './Spark'

type CardProps = {
  n: Server
  index: number
  layout: Layout
  settings: Settings
  crew: boolean
  read: Read
  duplicate: boolean
  targets?: Set<string>
  samples: readonly RateSample[]
}
const arrow = { tx: '↑', rx: '↓' },
  dirs = ['tx', 'rx'] as const
function Connections({ n }: { n: Server }) {
  const { ipv4, ipv6 } = n.status.connections
  return (
    <>
      TCP <b>{num(sum(ipv4.tcp, ipv6.tcp))}</b> · UDP <b>{num(sum(ipv4.udp, ipv6.udp))}</b> · 进程{' '}
      <b>{num(n.status.resources.tasks.processes)}</b>
    </>
  )
}
function Crew({ id }: { id: string }) {
  const c = characterOf(id),
    m = moodOf(id),
    tone = m === 'call' ? 'alert' : m
  return (
    <figure className="core-crew" data-mood={tone} title={c.name + ' · ' + MOOD_LABEL[m]}>
      <span className="core-crew-art">
        <Face person={c} pose={m === 'offline' ? 'sleep' : m === 'idle' ? 'coffee' : 'idle'} />
        {(tone === 'busy' || tone === 'alert') && (
          <svg className="core-crew-sweat" viewBox="0 0 20 22">
            <path d="M6 2C6 2 2 8 2 11a4 4 0 0 0 8 0C10 8 6 2 6 2Z" />
            {tone === 'alert' && <path d="M15 9s-3 4-3 6a3 3 0 0 0 6 0c0-2-3-6-3-6Z" />}
          </svg>
        )}
      </span>
      <figcaption>
        <b>{c.name}</b>
        <span>{MOOD_LABEL[m]}</span>
      </figcaption>
    </figure>
  )
}
function Head({ n, layout, crew, duplicate }: CardProps) {
  const title = nameOf(n) + (duplicate ? ' #' + n.id : '')
  return (
    <div className="nc-h">
      <span className="flag" title={n.metadata.region ?? ''}>
        {n.metadata.region || '--'}
      </span>
      {crew && layout === 'large' && <Crew id={n.id} />}
      <span className="nc-n" title={title}>
        {title}
      </span>
      {layout === 'probe' && groupOf(n) && groupOf(n) !== n.metadata.region && (
        <span className="pb-group">{groupOf(n)}</span>
      )}
      {layout !== 'list' && <span className="nc-arrow">↗</span>}
    </div>
  )
}
function Ring({ score, tone, label }: { score: Reading; tone: string; label: string }) {
  const length = Math.PI * 52
  return (
    <div className="pb-ring" title="健康：100 减去 CPU、内存和磁盘使用率的均值">
      <svg viewBox="0 0 60 60">
        <circle className="tr" cx="30" cy="30" r="26" />
        <circle
          className={'fg ' + tone}
          cx="30"
          cy="30"
          r="26"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - clamp(score) / 100)}
        />
      </svg>
      <b>{num(score, 0)}</b>
      <small>{label}</small>
    </div>
  )
}
function Usage({ n, dense = false }: { n: Server; dense?: boolean }) {
  const { mode, flow, used, limit, period, ratio } = quota(n)
  const label = !period ? '本月' : period === 'annual' ? '年配额' : '月配额'
  const title = `${period ? '计费周期' : '自然月'} · ${modeNames[mode]} · ↑ ${bytes(flow.tx)} ↓ ${bytes(flow.rx)}`
  const bar = <Thin value={ratio} warn={75} className="usage-bar" />
  return dense ? (
    <div className="pb-quota" title={title}>
      <span>{label}</span>
      {limit ? bar : <span className="soft">{modeNames[mode]}</span>}
      <b>
        {bytes(used)}
        {limit ? ' / ' + bytes(limit, 1) + ' · ' + pct(ratio, 0) : ''}
      </b>
    </div>
  ) : (
    <div className="node-usage" title={title}>
      <div className="usage-line">
        <span>
          {label} · {modeNames[mode]}
        </span>
        <b>
          {bytes(used)}
          {limit && <small> / {bytes(limit)}</small>}
        </b>
      </div>
      {limit && bar}
    </div>
  )
}

export function NodeCard(props: CardProps) {
  const { n, index, layout, settings: s, read } = props
  const {
      resources: r,
      network: { traffic },
    } = n.status,
    { rate, total, recent } = traffic
  const online = reach(n),
    off = online === false,
    dense = layout === 'probe',
    core = layout === 'large',
    echo = layout === 'list',
    act = dense && off && s.offline_joke === 'on'
  const live = (v: Reading) => (off ? null : v)
  const first = probes(n),
    p = first.filter((t) => !props.targets || props.targets.has(t.target)),
    rest = n.status.ping_probes.length - first.length
  const noProbe = first.length ? '当前未选择此节点的目标' : '未配置拨测'
  const net = (
    <>
      {dirs.map((k) => (
        <span key={k} className={k === 'tx' ? 'u' : 'd'}>
          <em>
            {arrow[k]} {k === 'tx' ? '上行' : '下行'}
          </em>
          <span>{speed(live(rate[k]))}</span>
        </span>
      ))}
    </>
  )
  if (echo) {
    const lines = p
    return (
      <a className={`nc echo-card ${off ? 'off' : ''}`} data-u={n.id} href={detailLink(n.id, true)}>
        <div className="echo-identity">
          <div className="echo-code">
            <span>◈ ECHO / {pad(index + 1)}</span>
            <span>↗</span>
          </div>
          <Head {...props} />
          <div className="echo-region">{groupOf(n) || n.host.platform.os || 'NODE LINK'}</div>
          <span className="echo-node-state">
            {statusName(online)} · {off ? '历史样本' : '链路采样'}
          </span>
          <div className="echo-live-net">
            {dirs.map((k) => (
              <span key={k}>
                {arrow[k]} <b>{speed(live(rate[k]))}</b>
              </span>
            ))}
          </div>
          <Usage n={n} />
          <span className="echo-window">
            节点 → 目标 / 1H
            <br />
            点击查看完整拨测历史
          </span>
        </div>
        <div className="echo-targets">
          {lines.length ? (
            lines.map((t) => <PingRow echo key={t.target} p={t} id={n.id} read={read} />)
          ) : (
            <div className="echo-empty">{noProbe}</div>
          )}
        </div>
      </a>
    )
  }
  const { plan, left, term, value } = invoice(n),
    h = n.host,
    threshold = limits(s)
  const payment = plan ? `${price(plan.currency, plan.price)} / ${periodNames[plan.cycle.period]}` : ''
  const expiry = term ? (
    <b
      className={`pb-left ${left! <= 7 ? 'h' : left! <= 30 ? 'w' : ''}`}
      title={'到期 ' + utc(term.end) + (value ? ' · 剩余价值 ' + price(value.currency, value.amount) : '')}
    >
      {left! < 0 ? '已过期' : `余 ${left} 天`}
    </b>
  ) : null
  const spec = [
    osShort(h.platform.os),
    layout === 'medium' ? null : h.cpu.model,
    h.cpu.logical_cores ? h.cpu.logical_cores + ' vCPU' : null,
    !dense ? bytes(h.memory.total_bytes) : null,
    core ? h.platform.virtualization : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const cpu = live(r.cpu.total_pct),
    ram = live(percent(n, 'memory')),
    disk = live(percent(n, 'disk'))
  const health = cpu != null && ram != null && disk != null ? 100 - (cpu + ram + disk) / 3 : null
  const rows = [
    ['cpu', 'CPU', cpu, h.cpu.logical_cores ? `${h.cpu.logical_cores} 核` : '--', h.cpu.model],
    [
      'ram',
      '内存',
      ram,
      bytes(h.memory.total_bytes),
      bytes(live(r.memory.used_bytes)) + ' / ' + bytes(h.memory.total_bytes),
    ],
    [
      'disk',
      '磁盘',
      disk,
      bytes(h.disk.total_bytes),
      bytes(live(r.disk.used_bytes)) + ' / ' + bytes(h.disk.total_bytes),
    ],
  ] as const
  const alarm = rows.some(([k, , v]) => v != null && v >= threshold[k]),
    warn = rows.some(([k, , v]) => v != null && v >= threshold[k] * 0.75)
  const bars = rows.map(([key, title, v, cap, tip]) => (
    <div key={key} title={tip || undefined} className={dense ? 'pb-bar' : 'resource'}>
      <span className={dense ? '' : 'resource-label'}>{title}</span>
      {!dense && <b>{pct(v, 0)}</b>}
      <Thin value={v} high={threshold[key]} kind={key} />
      {dense ? (
        <>
          <b>{pct(v, 0)}</b>
          <em>{cap}</em>
        </>
      ) : (
        <small className="resource-cap">{key === 'cpu' ? cap : tip}</small>
      )}
    </div>
  ))
  const state = (
    <>
      <Dot node={n} />
      {statusName(online)}
      {alarm ? ' · 告警' : ''} {!off && stack(n)}
    </>
  )
  const age = (
    <span className="data-age" title={time(n.client_timestamp, true)}>
      上报 {clock(new Date(n.client_timestamp))}
    </span>
  )
  const load = r.load.map((l) => num(live(l.value), 2)).join(' / ') || '--',
    windows = r.load.map((l) => windowLabel(l.period_ms)).join(' / ')
  const shortAct = seedOf(n.id) % 2 === 0 ? 'attack' : 'overload'
  const resource = read(query(n.id, 'resources', 1))
  const up = `UP ${runtime(live(uptime(n)))}`
  return (
    <a
      className={`nc ${dense ? 'pb' : ''} ${off ? 'off' : ''} ${alarm ? 'alert' : ''} ${act ? 'joke ' + shortAct : ''}`}
      data-u={n.id}
      href={detailLink(n.id)}
    >
      {dense && (
        <div className="pb-top">
          <span className="pb-state">{state}</span>
          <span className="pb-badge">{off ? 'OFFLINE' : online ? 'ONLINE' : 'UNKNOWN'}</span>
        </div>
      )}
      <Head {...props} />
      <div className={dense ? 'pb-spec' : 'nc-os'} title={spec}>
        {spec || '规格未提供'}
      </div>
      {dense ? (
        <>
          <div className="pb-plan">
            <Tags n={n} />
            {payment && <em className="pb-price">{payment}</em>}
            {expiry}
            {!payment && !n.metadata.tags.length && <span className="pb-none">未填写套餐</span>}
          </div>
          <div className="pb-main">
            <Ring
              score={health}
              tone={alarm || off ? 'h' : warn ? 'w' : ''}
              label={off ? 'LINK LOST' : '健康'}
            />
            <div className="pb-bars">{bars}</div>
          </div>
          <div className="pb-net">
            <div className="pb-rate">
              <div className="pb-net-h">
                <span>实时速率</span>
                <span className="pb-conn">
                  <Connections n={n} />
                </span>
              </div>
              {dirs.map((k) => (
                <div className={'pb-rate-r ' + (k === 'tx' ? 'u' : 'd')} key={k}>
                  <i>{arrow[k]}</i>
                  <span
                    className="pb-spark"
                    title={resource.value ? '近 1 小时速率 · 右端为实时上报' : '最近 10 分钟实时上报'}
                  >
                    <LiveRate state={resource} samples={props.samples} dir={k} />
                  </span>
                  <b>{speed(live(rate[k]))}</b>
                </div>
              ))}
            </div>
            <div className="pb-total">
              <span className="pb-net-h">累计流量</span>
              {dirs.map((k) => (
                <div className={k === 'tx' ? 'u' : 'd'} key={k}>
                  <i>{arrow[k]}</i>
                  <b>
                    <Value text={bytes(total[k])} />
                  </b>
                </div>
              ))}
            </div>
            <Usage n={n} dense />
          </div>
          <div className="pb-extra">
            <span>
              近 2h ↑ {bytes(recent.tx)} ↓ {bytes(recent.rx)}
            </span>
            <span title={'读 ' + speed(r.disk.read_rate) + ' · 写 ' + speed(r.disk.write_rate)}>
              I/O {speed(live(r.disk.read_rate))} / {speed(live(r.disk.write_rate))}
            </span>
          </div>
          <div className="pb-ping">
            {p.length ? (
              p.map((t) => <PingRow key={t.target} p={t} id={n.id} read={read} />)
            ) : (
              <div className="pb-line idle">
                <i>延迟</i>
                <span className="probe-empty">{noProbe}</span>
              </div>
            )}
            {rest > 0 && <div className="pb-more">另 {rest} 条 · 详情查看</div>}
          </div>
          <div className="pb-foot">
            {act ? (
              <>
                <span className="pb-alarm">
                  小剧场 · {shortAct === 'attack' ? '遭受攻击' : '过载'} · 链路中断
                </span>
                <span>LINK LOST</span>
              </>
            ) : (
              <>
                <span>{up}</span>
                <span className="pb-load" title={windows}>
                  负载 {load}
                </span>
                {age}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          {core && (
            <div className="core-tags">
              <Tags n={n} />
            </div>
          )}
          <div className="nc-b">{bars}</div>
          {core && (
            <div className="core-facts">
              <span title={windows}>负载</span>
              <b>{load}</b>
              <span>连接 · 任务</span>
              <b>
                <Connections n={n} />
              </b>
              <span>Swap</span>
              <b>
                {bytes(live(r.swap.used_bytes))} / {bytes(h.swap.total_bytes)}
              </b>
              <span>读 / 写</span>
              <b>
                {speed(live(r.disk.read_rate))} / {speed(live(r.disk.write_rate))}
              </b>
            </div>
          )}
          <div className={core ? 'core-network' : 'array-network'}>
            <div className="nc-net">{net}</div>
            {core && (
              <div className="net-history">
                <Spark state={resource} fields={['tx_bytes_per_second', 'rx_bytes_per_second']} />
              </div>
            )}
          </div>
          {core && (
            <div className="core-transfer">
              <span>
                累计 ↑ {bytes(total.tx)} ↓ {bytes(total.rx)}
              </span>
              <span>
                近 2h ↑ {bytes(recent.tx)} ↓ {bytes(recent.rx)}
              </span>
            </div>
          )}
          <Usage n={n} />
          <div className={core ? 'core-probes' : 'array-signal'}>
            {p.length ? (
              p.map((t) => {
                const s = stats(t)
                return (
                  <span
                    className={'core-probe' + (s.loss != null && s.loss >= 5 ? ' bad' : '')}
                    key={t.target}
                    title={t.target + ' · 成功均值 / 丢包'}
                  >
                    <i>{t.target}</i>
                    <b>{ms(s.latency)}</b>
                    <em>{pct(s.loss, 2)}</em>
                  </span>
                )
              })
            ) : (
              <span className="probe-empty">{noProbe}</span>
            )}
          </div>
          <div className="nc-foot">
            <span className={'nc-status ' + (alarm ? 'warn' : '')}>{state}</span>
            <span>{up}</span>
          </div>
          <div className={core ? 'core-meta' : 'array-expiry'}>
            <span>
              {term ? due(left) : ''} {core && payment}
            </span>
            {core && age}
          </div>
        </>
      )}
    </a>
  )
}

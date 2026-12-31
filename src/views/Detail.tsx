import { useState, type CSSProperties } from 'react'
import { query, ranges, type Server } from '../contract/bling'
import { limits, type Look, type Settings } from '../contract/site'
import { invoice } from '../domain/billing'
import { probes, nameOf, reach, uptime, groupOf, stack } from '../domain/signal'
import {
  bytes,
  clock,
  due,
  money,
  num,
  periodNames,
  price,
  runtime,
  statusName,
  utc,
  windowLabel,
} from '../art/format'
import { useHistory, useShifts } from '../state/history'
import { useChoice } from '../state/site'
import { useDesk } from '../state/terminal'
import { HeaderArt, Tags } from '../ui/Common'
import { Home } from '../ui/Home'
import { showTerminal } from '../ui/terminal/reveal'
import { Gauges, Hardware, ProbeDetails, TrafficBreakdown } from '../ui/Telemetry'
import { HistoryPanel } from './History'
import Terminal from './Terminal'

interface Props {
  n: Server
  nodes: Server[]
  settings: Settings
  updated: number
  moving: boolean
  dark: boolean
  look: Look
  ping: boolean
  poster: (id: string) => void
  targets?: Set<string>
}
export default function Detail({
  n,
  nodes,
  settings,
  updated,
  moving,
  dark,
  look,
  ping,
  poster,
  targets,
}: Props) {
  const [more, setMore] = useState(false),
    lines = probes(n, more),
    toggle = () => setMore((v) => !v)
  const home = settings.home_scene === 'on'
  const [resourceHours, setResourceHours] = useChoice<string>(
    'history-resources',
    '6',
    ranges.resources.map(String),
  )
  const key = query(n.id, 'resources', +resourceHours),
    { read } = useHistory([key])
  useShifts(home ? nodes.filter((x) => x.id !== n.id && groupOf(x) === groupOf(n)).concat(n) : [])
  const { plan, term, left, value } = invoice(n),
    {
      host: h,
      metadata: m,
      status: { resources: r },
    } = n
  const info = [
    ['OS', h.platform.os],
    ['CPU', [h.cpu.model, h.cpu.logical_cores && h.cpu.logical_cores + ' 核'].filter(Boolean).join(' × ')],
    ['VIRT', h.platform.virtualization],
    ['KERNEL', h.platform.kernel],
    ['ISP', m.provider],
  ]
  const online = reach(n)
  const cells = [
    ['状态', `${statusName(online)} · ${stack(n)}`],
    ['运行时长', runtime(online ? uptime(n) : null)],
    ['负载', r.load.map((l) => num(l.value, 2)).join(' / ') || '--'],
    ['进程 / 线程', num(r.tasks.processes) + ' / ' + num(r.tasks.threads)],
    ['交换', bytes(r.swap.used_bytes) + ' / ' + bytes(h.swap.total_bytes)],
    ['上报', clock(new Date(n.client_timestamp))],
  ]
  if (plan)
    cells.push(
      ['价格', price(plan.currency, plan.price) + ' / ' + periodNames[plan.cycle.period]],
      ['到期', due(left)],
    )
  if (value) cells.push(['剩余价值', money(value.currency, value.amount)])
  const title = nameOf(n)
  const desk = useDesk(),
    { tabs, activeId } = desk.view(n.id)
  function connect() {
    desk.open(n.id)
    showTerminal()
  }
  return (
    <section className="page on" id="pg-detail">
      <div className="ph">
        <div>
          <a className="back" href="#/">
            返回总览
          </a>
          <div className="det-head">
            <h1 id="detName" className={/[\u3400-\u9fff]/.test(title) ? 'cjk' : ''}>
              {title}
            </h1>
            <div className="sub" id="detSub">
              {[...new Set([groupOf(n), m.region, '节点详情'].filter(Boolean))].join(' · ')}
            </div>
            <div className="det-line">
              <div className="meta" id="detMeta">
                {info.map(([k, v]) =>
                  v ? (
                    <span key={k}>
                      {k} <b>{v}</b>
                    </span>
                  ) : null,
                )}
                <Tags n={n} />
              </div>
              <div className="det-actions">
                <button
                  className="det-poster det-tty"
                  id="detTerminal"
                  title="打开此节点的 WebSSH 终端，需要节点 TOTP 验证码"
                  onClick={connect}
                >
                  SSH 终端
                </button>
                <button className="det-poster" id="detPoster" data-poster={n.id} onClick={() => poster(n.id)}>
                  估算海报
                </button>
              </div>
            </div>
          </div>
        </div>
        <HeaderArt />
      </div>
      <div
        className="spec card"
        id="detSpec"
        style={{ '--spec-cols': Math.ceil(cells.length / 2) } as CSSProperties}
      >
        {cells.map(([label, v]) => (
          <div
            key={label}
            title={
              label === '负载'
                ? r.load.map((l) => windowLabel(l.period_ms) + ' ' + num(l.value, 3)).join(' · ')
                : label === '到期'
                  ? utc(term?.end ?? null)
                  : v
            }
          >
            <span>{label}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <Terminal {...{ id: n.id, nodes, look, dark }} />
      <div className="home-row">
        {home && (
          <Home
            {...{
              n,
              nodes,
              lines: lines.filter((p) => !targets || targets.has(p.target)),
              moving,
              dark,
              duty: settings.duty_room === 'on',
              remote: tabs.find((tab) => tab.id === activeId) ?? null,
              tabs: tabs.length,
              connect,
            }}
          />
        )}
        <Gauges n={n} limits={limits(settings)} state={read(key)} />
      </div>
      <ProbeDetails {...{ n, lines, more, toggle }} />
      <HistoryPanel {...{ n, lines, more, toggle, ping, resourceHours, setResourceHours }} />
      <TrafficBreakdown n={n} />
      <Hardware n={n} updated={updated} />
    </section>
  )
}

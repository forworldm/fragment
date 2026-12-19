import type { ReactNode } from 'react'
import type { Server, Probe, Pair, Cycle, Reading, RecordState } from '../contract/bling'
import type { Limits } from '../contract/site'
import { invoice, quota, since, periodAt, both } from '../domain/billing'
import { reach, stack, uptime, stats, percent, groupOf } from '../domain/signal'
import {
  bytes,
  modeNames,
  ms,
  num,
  pct,
  speed,
  utc,
  time,
  windowLabel,
  zone,
  resetNames,
  periodNames,
  statusName,
  money,
  price,
} from '../art/format'
import { Thin, Value } from './Common'
import { Spark } from './Spark'

type Rows = [string, ReactNode][]
function Facts({ rows }: { rows: Rows }) {
  return (
    <dl className="nm-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? '--'}</dd>
        </div>
      ))}
    </dl>
  )
}
function duration(seconds: Reading) {
  if (seconds == null) return '--'
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ${Math.floor(seconds % 60)}s`
}
export function Gauges({ n, limits, state }: { n: Server; limits: Limits; state: RecordState<'resources'> }) {
  const {
      resources: r,
      network: {
        traffic: { rate },
      },
    } = n.status,
    h = n.host
  const rows = [
    [
      'cpu',
      '处理器',
      r.cpu.total_pct,
      `${h.cpu.logical_cores ?? '--'} 核 · 负载 ${num(r.load[0]?.value, 2)}`,
      'cpu_percent',
    ],
    [
      'ram',
      '内存',
      percent(n, 'memory'),
      bytes(r.memory.used_bytes) + ' / ' + bytes(h.memory.total_bytes),
      'memory_percent',
    ],
    [
      'disk',
      '磁盘',
      percent(n, 'disk'),
      bytes(r.disk.used_bytes) + ' / ' + bytes(h.disk.total_bytes),
      'disk_percent',
    ],
  ] as const
  const live = (v: Reading) => (reach(n) === false ? null : v)
  return (
    <div className="dg" id="detGauges">
      {rows.map(([k, label, v, sub, key]) => (
        <div key={k} className={'card dg-cell dg-' + k}>
          <div className="dg-h">
            <span className="k">{label}</span>
            <span className="s">{sub}</span>
          </div>
          <span className="dg-spark">
            <Spark state={state} fields={[key]} />
          </span>
          <b className="dg-v">
            {num(live(v), v != null && v < 10 ? 1 : 0)}
            {live(v) != null && <small>%</small>}
          </b>
          <Thin value={live(v)} high={limits[k]} />
        </div>
      ))}
      <div className="card dg-cell dg-net">
        <div className="dg-h">
          <span className="k">网络</span>
          <span className="s">
            {stack(n)} · {statusName(reach(n))}
          </span>
        </div>
        <span className="dg-spark">
          <Spark state={state} fields={['tx_bytes_per_second', 'rx_bytes_per_second']} area={false} />
        </span>
        <div className="dg-v net">
          <span>
            <em className="up">↑</em>
            {speed(live(rate.tx))}
          </span>
          <span>
            <em className="dn">↓</em>
            {speed(live(rate.rx))}
          </span>
        </div>
      </div>
    </div>
  )
}
export function ProbeDetails({
  n,
  lines,
  more,
  toggle,
}: {
  n: Server
  lines: Probe[]
  more: boolean
  toggle: () => void
}) {
  const count = n.status.ping_probes.length
  return (
    <section className="card traffic-panel current-probes">
      <div className="traffic-heading">
        <h2>{reach(n) === false ? '最近拨测 · 离线' : '实时拨测'}</h2>
        {count > 3 && (
          <button className="nm-action" onClick={toggle} aria-expanded={more}>
            {more ? '收起其他目标' : `展开其他 ${count - 3} 个目标`}
          </button>
        )}
      </div>
      {!lines.length ? (
        <span className="usage-note">此节点尚未配置拨测</span>
      ) : (
        <div className="probe-readings">
          {lines.map((p) => {
            const { success, latency, loss, deviation } = stats(p)
            return (
              <div key={p.target} className="probe-reading">
                <h3>
                  <i className={loss == null ? '' : loss >= 5 ? 'bad' : loss > 0 ? 'warn' : 'good'} />
                  {p.target}
                </h3>
                <Facts
                  rows={[
                    ['成功均值', ms(latency)],
                    ['丢包率', pct(loss, 3)],
                    ['最小 / 最大', ms(p.min_latency_ms) + ' / ' + ms(p.max_latency_ms)],
                    ['方差 / 标准差', num(p.latency_variance_ms2, 4, ' ms²') + ' / ' + ms(deviation)],
                    ['探测 / 成功 / 丢包', `${p.ping_count} / ${success} / ${p.loss_count}`],
                    ['成功延迟总和', ms(p.latency_sum_ms)],
                    ['最近采样', time(p.timestamp, true)],
                  ]}
                />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
const cycleInfo = (cycle: Cycle) =>
  `${cycle.date} · ${cycle.offset_ms == null ? '--' : cycle.offset_ms + ' ms'}`
export function TrafficBreakdown({ n }: { n: Server }) {
  const {
    traffic,
    snapshots: { calendar, billing },
  } = n.status.network
  const { total, recent } = traffic,
    q = quota(n),
    plan = n.service_plan.traffic,
    cycle = plan?.cycle
  const reset = cycle && cycle.period !== 'one_time' ? periodAt(cycle, Date.now()) : null
  const rows: [string, Pair, Pair?][] = [
    ['近 2 小时', recent],
    ...(
      [
        ['自然日', calendar.day],
        ['自然月', calendar.month],
        ['自然年', calendar.year],
        ['计费日', billing.daily],
        ['计费月', billing.monthly],
        ['计费年', billing.annual],
      ] as [string, Pair][]
    ).map(([title, start]): [string, Pair, Pair] => [title, since(total, start), start]),
    ['累计', total],
  ]
  const entries: [string, Reading][] = [
    ['累计上传', total.tx],
    ['累计下载', total.rx],
    ['累计双向', both(total)],
  ]
  if (plan)
    entries.push(
      ['配置配额', plan.limit_bytes],
      [q.period ? '计费用量' : '自然月收发', q.used],
      ['配额剩余', q.remaining],
    )
  return (
    <section className="card traffic-panel" id="detTraffic">
      <div className="traffic-heading">
        <h2>流量与配额</h2>
        <span>
          {plan ? `${resetNames[plan.cycle.period]} · ${modeNames[plan.accounting_mode]}` : '未设配额'}
        </span>
      </div>
      <div className={'traffic-values' + (plan ? '' : ' no-quota')}>
        {entries.map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <b>
              <Value text={bytes(v, 2)} />
            </b>
          </div>
        ))}
      </div>
      {q.limit != null && (
        <>
          <Thin className="usage-bar" value={q.ratio} />
          <div className="usage-note">
            已用 {pct(q.ratio, 2)}
            {q.used != null && q.used > q.limit ? ' · 已超出 ' + bytes(q.used - q.limit) : ''}
          </div>
        </>
      )}
      {plan && !q.period && <div className="usage-note">本周期用量未知 · 自然月流量不计入配额进度</div>}
      {cycle && (
        <div className="reset-line">
          {cycle.period === 'one_time' ? '无周期性重置' : '下次重置 ' + utc(reset?.end ?? null)} · 周期日期 /
          偏移 {cycleInfo(cycle)}
        </div>
      )}
      <div className="tbl-wrap">
        <table className="mx flow-table">
          <thead>
            <tr>
              <th>统计周期</th>
              <th>↓ 接收</th>
              <th>↑ 发送</th>
              <th>双向</th>
              <th>起点接收</th>
              <th>起点发送</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, p, base]) => (
              <tr key={label}>
                <td>{label}</td>
                {[p.rx, p.tx, both(p), base?.rx ?? null, base?.tx ?? null].map((value, i) => (
                  <td key={i} title={value == null ? '' : value + ' B'}>
                    {bytes(value, 2)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
export function Hardware({ n, updated }: { n: Server; updated: number }) {
  const {
    metadata: m,
    host: h,
    status: { resources: r, connections, network },
  } = n
  const { plan, term, monthly, perCore, value } = invoice(n)
  const slices = [
    ['用户', r.cpu.user_pct, 'blue'],
    ['系统', r.cpu.system_pct, 'cyan'],
    ['IO 等待', r.cpu.iowait_pct, 'amber-fill'],
    ['被抢占', r.cpu.steal_pct, 'coral'],
  ] as const
  const resources: Rows = [
    ['总使用率', pct(r.cpu.total_pct, 2)],
    ...r.load.map(({ period_ms, value }): [string, string] => [
      windowLabel(period_ms) + ' 负载',
      num(value, 3),
    ]),
    [
      '交换空间',
      bytes(r.swap.used_bytes) + ' / ' + bytes(h.swap.total_bytes) + ' · ' + pct(percent(n, 'swap')),
    ],
    ['磁盘读取', speed(r.disk.read_rate)],
    ['磁盘写入', speed(r.disk.write_rate)],
    ['进程 / 线程', `${num(r.tasks.processes)} / ${num(r.tasks.threads)}`],
  ]
  const payment: Rows = plan
    ? [
        ['付款计划', `${price(plan.currency, plan.price)} · ${periodNames[plan.cycle.period]}`],
        ['自动续费', plan.auto_renew ? '是' : '否'],
        ['周期日期 / 偏移', cycleInfo(plan.cycle)],
        ['付款到期', utc(term?.end ?? null)],
        ['月均 / 每核', money(plan.currency, monthly) + ' / ' + money(plan.currency, perCore)],
        ['剩余价值', money(plan.currency, value?.amount ?? null)],
      ]
    : [['付款计划', '未设置']]
  return (
    <div className="detail-list">
      <section className="card traffic-panel">
        <h2>资源明细</h2>
        <div className="split-bar">
          {slices.map(([label, v, c]) => (
            <i
              key={label}
              title={label + pct(v, 2)}
              style={{ width: (v ?? 0) + '%', background: `var(--${c})` }}
            />
          ))}
        </div>
        <div className="lg">
          {slices.map(([k, v, c]) => (
            <span key={k}>
              <i style={{ background: `var(--${c})` }} />
              {k} {pct(v, 2)}
            </span>
          ))}
        </div>
        <Facts rows={resources} />
      </section>
      <section className="card traffic-panel">
        <h2>协议栈与连接</h2>
        {(['ipv4', 'ipv6'] as const).map((key) => {
          const ip = network.ip_probe[key],
            sockets = connections[key]
          return (
            <div className="protocol" key={key}>
              <h3>
                IPv{key.slice(-1)} · {statusName(ip.online)}
              </h3>
              <Facts
                rows={[
                  ['探测来源', ip.source],
                  ['报告地区', ip.reported_region],
                  ['TCP / UDP', num(sockets.tcp) + ' / ' + num(sockets.udp)],
                  ['TIME_WAIT / RAW', num(sockets.time_wait) + ' / ' + num(sockets.raw)],
                ]}
              />
            </div>
          )
        })}
      </section>
      <section className="card traffic-panel">
        <h2>节点信息</h2>
        <Facts
          rows={[
            ['ID', n.id],
            ['服务商', m.provider],
            ['地区', m.region],
            ['分组', groupOf(n) || '--'],
            ['排序', m.order],
            ['自定义', m.custom],
            ['时区', zone(m.timezone_offset_ms)],
            ['系统', h.platform.os],
            ['内核', h.platform.kernel],
            ['虚拟化', h.platform.virtualization],
            ['处理器', h.cpu.model],
            ['逻辑核心', h.cpu.logical_cores],
          ]}
        />
      </section>
      <section className="card traffic-panel">
        <h2>运行与付款</h2>
        <Facts
          rows={[
            ['启动时间', time(h.platform.boot_time, true)],
            ['上报时运行', duration(uptime(n))],
            ['节点上报', time(n.client_timestamp, true)],
            ['快照更新', time(updated, true)],
            ...payment,
          ]}
        />
      </section>
    </div>
  )
}

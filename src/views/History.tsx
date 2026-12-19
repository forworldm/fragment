import { useState, Fragment } from 'react'
import {
  query,
  ranges,
  type Server,
  type Probe,
  type RecordState,
  type Kind,
  type RequestKey,
  type Read,
  type ResourcePoint,
  type ProbePoint,
  type History,
} from '../contract/bling'
import { loads } from '../domain/signal'
import { bucketStep, daySum, probePeriod } from '../domain/timeline'
import { calendarAxis, type Trace, type Axis } from '../art/plot'
import { ms, num, pct, problem, windowLabel } from '../art/format'
import { useHistory } from '../state/history'
import { useChoice } from '../state/site'
import { Feedback, Periods } from '../ui/Common'
import { Plot, Sync } from '../ui/Plot'

const palette = ['blue', 'cyan', 'amber-fill', 'coral', 'violet', 'disk', '#cd6bce', '#5ca037', '#cb7656']
const color = (i: number) => palette[i % palette.length]
const tabs = {
  resources: '负载',
  probes: '延迟',
  traffic: '流量',
  'traffic/days': '每日流量',
  availability: '可用率',
}
type Tab = keyof typeof tabs
const defaults: Record<Tab, number> = {
  resources: 6,
  probes: 6,
  traffic: 24,
  'traffic/days': 720,
  availability: 720,
}
const axisFor = (packet?: History<Kind>): Axis | undefined =>
  packet && { meta: packet.meta, step: bucketStep(packet) }
function bundle(states: RecordState<Kind>[]): RecordState<Kind> {
  return {
    value: states
      .flatMap((s) => (s.value ? [s.value] : []))
      .sort((a, b) => b.meta.generated_at_ms - a.meta.generated_at_ms)[0],
    busy: states.some((s) => s.busy),
    issue: states.find((s) => s.issue)?.issue,
  }
}
function Resources({ n, hours, read }: { n: Server; hours: number; read: Read }) {
  const state = read(query(n.id, 'resources', hours))
  const periods = loads(n),
    avgs = periods.map((window) => read(query(n.id, 'load', hours, window)))
  const combined = bundle(avgs)
  const axis = axisFor(bundle([state, combined]).value)
  const line = (k: keyof ResourcePoint, label: string, ink: string): Trace => ({
    label,
    color: ink,
    points: (state.value?.data.points ?? []).map((p) => [p.at_ms, p[k]]),
  })
  return (
    <>
      <Plot
        id="chCpu"
        title="处理器"
        code="CPU"
        state={state}
        axis={axis}
        lines={[line('cpu_percent', 'CPU', 'blue')]}
        unit="cpu"
      />
      <Plot
        id="chRam"
        title="内存"
        code="MEMORY"
        state={state}
        axis={axis}
        lines={[line('memory_percent', '内存', 'cyan')]}
        unit="%"
      />
      <Plot
        id="chDisk"
        title="磁盘"
        code="DISK"
        state={state}
        axis={axis}
        lines={[line('disk_percent', '磁盘', 'disk')]}
        unit="%"
      />
      <Plot
        id="chConn"
        title="连接数"
        code="CONNECTIONS"
        state={state}
        axis={axis}
        unit="count"
        lines={[
          line('ipv4_tcp', 'IPv4 TCP', 'blue'),
          line('ipv4_udp', 'IPv4 UDP', 'cyan'),
          line('ipv6_tcp', 'IPv6 TCP', 'amber-fill'),
          line('ipv6_udp', 'IPv6 UDP', 'coral'),
        ]}
      />
      <Plot
        id="chTasks"
        title="进程与线程"
        code="TASKS"
        state={state}
        axis={axis}
        unit="count"
        lines={[line('processes', '进程', 'blue'), line('threads', '线程', 'cyan')]}
      />
      {periods.length > 0 && (
        <Plot
          id="chLoad"
          title="平均负载"
          code="LOAD"
          state={combined}
          axis={axis}
          unit=""
          lines={periods.map((window, i) => ({
            label: windowLabel(window),
            color: color(i),
            points: avgs[i].value?.data.points.map((p) => [p.at_ms, p.load]) ?? [],
          }))}
        />
      )}
      {!!periods.length && avgs.some((s) => !s.value?.data.points.length) && (
        <div className="load-notes">
          {avgs.map((s, i) =>
            s.value?.data.points.length ? null : (
              <span key={i}>
                {windowLabel(periods[i])} <Feedback state={s} small />
              </span>
            ),
          )}
        </div>
      )}
      <Plot
        wide
        id="chNet"
        title="网络速率"
        code="BANDWIDTH"
        state={state}
        axis={axis}
        unit="bytes"
        lines={[
          line('tx_bytes_per_second', '↑ 上行 OUT', 'blue'),
          line('rx_bytes_per_second', '↓ 下行 IN', 'cyan'),
        ]}
      />
    </>
  )
}
interface ProbeProps {
  n: Server
  lines: Probe[]
  hours: number
  read: Read
}
function ProbeHistory({ n, lines, hours, read }: ProbeProps) {
  const [split, setSplit] = useState(false),
    [band, setBand] = useState(true)
  if (!lines.length) return <div className="empty">此节点尚未配置拨测</div>
  const states = lines.map((p) => read(query(n.id, 'probes', hours, p.target)))
  const axis = axisFor(bundle(states).value)
  const rows = states.map((state, i) => ({
    state,
    i,
    label: lines[i].target,
    points: state.value?.data.points ?? [],
  }))
  return (
    <>
      <div className="probe-config">
        <div className="pills">
          <button className={!split ? 'on' : ''} onClick={() => setSplit(false)}>
            合并对比
          </button>
          <button className={split ? 'on' : ''} onClick={() => setSplit(true)}>
            逐线路
          </button>
        </div>
        <label>
          <input type="checkbox" checked={band} onChange={(e) => setBand(e.target.checked)} /> 最小 / 最大范围
        </label>
      </div>
      <div className="history-summaries">
        {rows.map(({ state, label, points, i }) => {
          const info = probePeriod(points)
          return (
            <div className="card" key={label}>
              <b>
                <i style={{ background: `var(--${color(i)})` }} />
                {label}
              </b>
              {state.value?.data.points.length ? (
                <>
                  <span>
                    延迟桶均值 <strong>{ms(info.average)}</strong>
                  </span>
                  <span>丢包率桶均值 {pct(info.loss, 2)}</span>
                  <span>
                    最小 / 最大 {ms(info.low)} / {ms(info.high)}
                  </span>
                </>
              ) : (
                <Feedback state={state} probe small />
              )}
            </div>
          )
        })}
      </div>
      {(split ? rows.map((v) => [v]) : [rows]).map((group) => {
        const state = bundle(group.map((r) => r.state))
        const series = (key: keyof ProbePoint): Trace[] =>
          group.map(({ label, i, points }) => ({
            label,
            color: color(i),
            points: points.map((p) => [p.at_ms, p[key]]),
            band:
              key === 'latency_ms' && band
                ? points.map((p) => [p.at_ms, p.min_latency_ms, p.max_latency_ms])
                : undefined,
          }))
        const prefix = split ? group[0].label + ' · ' : ''
        return (
          <Fragment key={prefix}>
            <Plot
              wide
              probe
              title={prefix + '成功延迟'}
              code="LATENCY"
              state={state}
              axis={axis}
              unit="ms"
              lines={series('latency_ms')}
            />
            <Plot
              probe
              title={prefix + '丢包率'}
              code="LOSS"
              state={state}
              axis={axis}
              unit="%"
              lines={series('packet_loss_percent')}
            />
            <Plot
              probe
              title={prefix + '延迟方差'}
              code="VARIANCE"
              state={state}
              axis={axis}
              unit="ms²"
              lines={series('latency_variance_ms2')}
            />
          </Fragment>
        )
      })}
    </>
  )
}
function Volume({
  n,
  tab,
  hours,
  read,
}: {
  n: Server
  tab: 'traffic' | 'traffic/days'
  hours: number
  read: Read
}) {
  const state = read(query(n.id, tab, hours)),
    packet = state.value,
    daily = tab !== 'traffic'
  const [mode, setMode] = useChoice<string>('chart-' + tab, daily ? 'bar' : 'line', ['bar', 'line'])
  const rows = packet?.data.points ?? []
  const days = rows.flatMap((p) => ('day' in p ? [p.day] : []))
  const axis =
    daily && packet ? calendarAxis(packet.meta, days, n.metadata.timezone_offset_ms ?? 0) : axisFor(packet)
  const dayMap = new Map([...(axis?.dates?.entries() ?? [])].map(([at, s]) => [s, at]))
  const total = daySum(rows)
  const traces: Trace[] = (['tx_mib', 'rx_mib'] as const).map((key, i) => ({
    label: i ? '↓ 接收' : '↑ 发送',
    color: color(i),
    points: rows.map((p) => ['day' in p ? dayMap.get(p.day)! : p.at_ms, p[key]]),
  }))
  return (
    <>
      <div className="probe-config">
        <span>
          {daily ? '节点日历日' : '每 3 分钟'} · MiB{' '}
          {total && ` · 已记录 ↑ ${num(total.tx, 2)} ↓ ${num(total.rx, 2)}`}
        </span>
        <div className="pills">
          <button className={mode === 'line' ? 'on' : ''} onClick={() => setMode('line')}>
            曲线
          </button>
          <button className={mode === 'bar' ? 'on' : ''} onClick={() => setMode('bar')}>
            柱状
          </button>
        </div>
      </div>
      <Plot
        wide
        state={state}
        title={daily ? '每日流量' : '流量趋势'}
        code={daily ? 'DAILY' : 'TRAFFIC / 180S'}
        axis={axis}
        unit="MiB"
        lines={traces}
        bars={mode === 'bar'}
      />
    </>
  )
}
function Availability({ n, hours, read }: { n: Server; hours: number; read: Read }) {
  const state = read(query(n.id, 'availability', hours)),
    packet = state.value
  const axis =
    packet &&
    calendarAxis(
      packet.meta,
      packet.data.points.map((p) => p.day),
    )
  const values = new Map(packet?.data.points.map((p) => [p.day, p.online_percent]))
  const days = [...(axis?.dates ?? [])]
  return (
    <>
      <div className="probe-config">UTC 已结束日 · 未知表示无观测或在线时长为零</div>
      <Plot
        wide
        state={state}
        title="在线可用率"
        code="AVAILABILITY"
        unit="%"
        axis={axis}
        bars
        lines={[
          { label: '在线可用率', color: 'cyan', points: days.map(([t, d]) => [t, values.get(d) ?? null]) },
        ]}
      />
      {!!packet?.data.points.length && (
        <div className="availability">
          {days.map(([, d]) => {
            const v = values.get(d),
              title = `${d} UTC · ${v == null ? '未知' : pct(v)}`
            return (
              <span
                key={d}
                tabIndex={0}
                title={title}
                className={v == null ? 'unknown' : v >= 99 ? 'good' : v >= 90 ? 'warn' : 'bad'}
              >
                {d.slice(5)} <b>{v == null ? '未知' : pct(v)}</b>
              </span>
            )
          })}
        </div>
      )}
    </>
  )
}

interface Props {
  n: Server
  lines: Probe[]
  more: boolean
  toggle: () => void
  ping: boolean
  resourceHours: string
  setResourceHours: (s: string) => void
}
export function HistoryPanel({ n, lines, more, toggle, ping, resourceHours, setResourceHours }: Props) {
  const [tab, pick] = useState<Tab>(ping ? 'probes' : 'resources')
  const choices = ranges[tab === 'probes' ? 'resources' : tab]
  const otherRange = useChoice<string>('history-' + tab, String(defaults[tab]), choices.map(String))
  const [span, setSpan] = tab === 'resources' ? ([resourceHours, setResourceHours] as const) : otherRange
  const hours = +span
  const requests: RequestKey[] =
    tab === 'resources'
      ? [query(n.id, tab, hours), ...loads(n).map((w) => query(n.id, 'load', hours, w))]
      : tab === 'probes'
        ? lines.map((p) => query(n.id, tab, hours, p.target))
        : [query(n.id, tab, hours)]
  const { read, refresh } = useHistory(requests)
  const failure = requests.map((q) => read(q)).find((r) => r.issue)
  return (
    <div className="sec history-section">
      <div className="sec-h">
        <div className="sec-t">
          <h2 className="zh" id="detChartT">
            {tabs[tab]}曲线
          </h2>
          <span className="en">HISTORY</span>
        </div>
        <div className="sec-ctl">
          <div className="pills" id="detTabs">
            {(Object.keys(tabs) as Tab[]).map((k) => (
              <button
                data-t={k}
                key={k}
                aria-pressed={tab === k}
                className={tab === k ? 'on' : ''}
                onClick={() => pick(k)}
              >
                {tabs[k]}
              </button>
            ))}
          </div>
          <Periods id="detHours" choices={choices} hours={hours} onPick={(h) => setSpan(String(h))} />
          <button className="nm-action" onClick={refresh} title="刷新历史">
            刷新 ↻
          </button>
        </div>
      </div>
      {failure && (
        <div className="history-error">
          {problem(failure.issue, tab === 'probes')}
          {failure.value ? ' · 已保留上次记录' : ''}
        </div>
      )}
      <div key={tab + hours} id="detCharts" className="charts">
        <Sync>
          {tab === 'resources' ? (
            <Resources {...{ n, hours, read }} />
          ) : tab === 'probes' ? (
            <ProbeHistory {...{ n, lines, hours, read }} />
          ) : tab === 'availability' ? (
            <Availability {...{ n, hours, read }} />
          ) : (
            <Volume {...{ n, hours, tab, read }} />
          )}
        </Sync>
      </div>
      {tab === 'probes' && n.status.ping_probes.length > 3 && (
        <button className="nm-action more" onClick={toggle}>
          {more ? '收起其他目标' : '展开其他目标曲线'}
        </button>
      )}
    </div>
  )
}

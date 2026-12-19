import { useState, type CSSProperties } from 'react'
import { query, ranges, type Server, type History } from '../contract/bling'
import { heartbeat, probePeriod } from '../domain/timeline'
import { nameOf } from '../domain/signal'
import { ms, pct, problem, time } from '../art/format'
import { useHistory } from '../state/history'
import type { useTargets } from '../state/targets'
import { RowLink, Indicator, Loading, Periods, HeaderArt } from '../ui/Common'

function Strip({ packet }: { packet: History<'probes'> }) {
  const cells = heartbeat(packet)
  const lats = cells.flatMap((c) => (c.v == null ? [] : [c.v])).sort((a, b) => a - b)
  const top = lats[Math.floor(lats.length * 0.98)] || 1
  const colors = { stable: 'g', unstable: 'w', lost: 'b', missing: '' }
  return (
    <div className="hs">
      {cells.map((c) => (
        <i
          key={c.at}
          title={time(c.at) + ' · ' + ms(c.v) + ' · ' + pct(c.loss, 2)}
          className={colors[c.quality]}
          style={{
            height:
              c.quality === 'missing'
                ? undefined
                : `${c.v == null ? 100 : Math.round(28 + 72 * Math.min(1, c.v / top))}%`,
          }}
        />
      ))}
    </div>
  )
}
export default function Stability({
  nodes,
  targets,
}: {
  nodes: Server[]
  targets: ReturnType<typeof useTargets>
}) {
  const { names, defaults, change, choose, group, selected } = targets
  const [period, hours] = useState(24),
    [target, pick] = useState('')
  const current = names.includes(target) ? target : names[0]
  const jobs = nodes
    .filter((n) => n.status.ping_probes.some((p) => p.target === current))
    .map((n) => query(n.id, 'probes', period, current))
  const { read, refresh } = useHistory(jobs)
  const seen = jobs.flatMap((q) => {
    const p = read(q).value
    return p ? heartbeat(p).filter((c) => c.quality !== 'missing') : []
  })
  const count = (key: string) => seen.filter((c) => c.quality === key).length
  const data = nodes.map((n) => {
    const state = n.status.ping_probes.some((p) => p.target === current)
      ? read(query(n.id, 'probes', period, current))
      : undefined
    const info = probePeriod(state?.value?.data.points ?? [])
    return { n, state, ...info }
  })
  const max = Math.max(1, ...data.map((m) => m.high ?? 0)),
    topAvg = Math.max(1, ...data.map((m) => m.average ?? 0))
  return (
    <section className="page on" id="pg-stability">
      <div className="ph ph-line">
        <div>
          <h1 className="cjk">链路稳定性</h1>
          <span className="kicker">
            <i />
            PROBE MATRIX
          </span>
          <div className="sub">延迟与丢包</div>
          <div className="meta" id="stMeta">
            <span>
              稳定<b>{seen.length ? pct((100 * count('stable')) / seen.length) : '--'}</b>
            </span>
            <span>
              抖动<b>{seen.length ? count('unstable') : '--'} 段</b>
            </span>
            <span>
              丢包<b>{seen.length ? count('lost') : '--'} 段</b>
            </span>
          </div>
        </div>
        <HeaderArt />
      </div>
      <div className="sec" style={{ marginTop: 28 }}>
        <div className="sec-h">
          <div className="sec-t">
            <h2 className="zh">拨测矩阵</h2>
            <span className="en">LATENCY / LOSS</span>
          </div>
          <div className="sec-ctl">
            <div className="pills" id="stTasks">
              {names.map((k) => (
                <button key={k} data-t={k} className={k === current ? 'on' : ''} onClick={() => pick(k)}>
                  {k}
                </button>
              ))}
            </div>
            <Periods id="stHours" choices={ranges.resources} hours={period} onPick={hours} />
            <button className="nm-action" onClick={refresh}>
              刷新拨测 ↻
            </button>
          </div>
        </div>
        {names.length ? (
          <>
            <div className="tbl-wrap" id="stBody">
              <table className="mx">
                <thead>
                  <tr>
                    <th>节点</th>
                    <th>延迟桶均</th>
                    <th className="mm">最小 / 最大</th>
                    <th>丢包桶均</th>
                    <th className="rg">地区</th>
                    <th>
                      {period <= 24 ? period + ' 小时' : period / 24 + ' 天'}
                      <span className="mm"> · {period <= 24 ? '分钟' : '小时'}桶</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.map(({ n, state, average, high, low, loss }) => {
                    const title = `${nameOf(n)} · ${n.metadata.region ?? '--'} · ${ms(low)} / ${ms(high)} · ${pct(loss, 2)}`
                    return (
                      <RowLink key={n.id} node={n} ping title={title}>
                        <td
                          className={average != null ? 'hx-db' : ''}
                          style={{ '--v': (average ?? 0) / topAvg } as CSSProperties}
                        >
                          {ms(average)}
                        </td>
                        <td
                          className={'mm ' + (low != null && high != null ? 'hx-rg' : '')}
                          style={{ '--a': (low ?? 0) / max, '--b': (high ?? 0) / max } as CSSProperties}
                        >
                          {ms(low)} / {ms(high)}
                        </td>
                        <td
                          className={loss != null ? 'hx-db hx-loss' : ''}
                          style={
                            {
                              '--v': Math.min(1, (loss ?? 0) / 20),
                              color:
                                loss != null && loss >= 5
                                  ? 'var(--coral)'
                                  : loss != null && loss > 0.5
                                    ? 'var(--amber)'
                                    : '',
                            } as CSSProperties
                          }
                        >
                          {pct(loss, 2)}
                        </td>
                        <td className="rg">{n.metadata.region || '--'}</td>
                        <td className="strip-c">
                          {!state ? (
                            '未配置此目标'
                          ) : !state.value && state.busy ? (
                            <Loading />
                          ) : !state.value?.data.points.length ? (
                            <span className="soft">{problem(state.issue, true)}</span>
                          ) : (
                            <>
                              <Indicator state={state} />
                              <Strip packet={state.value} />
                            </>
                          )}
                        </td>
                      </RowLink>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="legend">
              <span>
                <i style={{ background: 'linear-gradient(var(--cyan), var(--blue))' }} />
                稳定
              </span>
              <span>
                <i style={{ background: 'var(--amber-fill)' }} />
                抖动 / 轻微丢包
              </span>
              <span>
                <i style={{ background: 'var(--coral)' }} />
                丢包 ≥ 5%
              </span>
              <span>
                <i style={{ background: 'var(--line)' }} />
                无数据
              </span>
              <span>柱高 = 相对延迟</span>
            </div>
          </>
        ) : (
          <div className="empty">尚未配置拨测目标</div>
        )}
      </div>
      {names.length > 0 && (
        <div className="sec stab-echo">
          <div className="sec-h">
            <div className="sec-t">
              <h2 className="zh">拨测目标</h2>
              <span className="en">总览、家里的网络面板与星图</span>
            </div>
          </div>
          <div className="echo-tools">
            <div className="echo-tool-row">
              {defaults.length > 0 && (
                <div className="pills">
                  <button className={group === 'preset' ? 'on' : ''} onClick={() => choose('preset')}>
                    {defaults.length === 4 ? '默认四线' : '默认目标'}
                  </button>
                  <button className={group === 'custom' ? 'on' : ''} onClick={() => choose('custom')}>
                    自定义目标
                  </button>
                </div>
              )}
              {group === 'preset' ? (
                <div className="usage-note">{defaults.join(' · ')}</div>
              ) : (
                <details id="echoCustomPicker">
                  <summary>
                    选择目标 · {selected?.size ?? names.length} / {names.length}
                  </summary>
                  <div id="echoTargetOptions">
                    {names.map((name) => (
                      <label key={name}>
                        <input
                          type="checkbox"
                          checked={!selected || selected.has(name)}
                          onChange={() => change(name)}
                        />
                        {name}
                      </label>
                    ))}
                  </div>
                  <button id="echoAllTargets" onClick={() => change()}>
                    显示全部
                  </button>
                </details>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

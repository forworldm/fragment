import type { CSSProperties } from 'react'
import type { Server } from '../contract/bling'
import { detailLink } from '../contract/site'
import { compare, nameOf } from '../domain/signal'
import { ledger, groups, type Ledger, type Amounts } from '../domain/ledger'
import { price, pct, periodNames, money, utc } from '../art/format'
import { regionName } from '../art/sky/places'
import { useChoice } from '../state/site'
import { Heading, Dot } from '../ui/Common'
import { Tile } from '../ui/Summary'
import { useWidth, useTip } from '../ui/Floating'

function amounts(map: Amounts) {
  return [...map].map(([c, v]) => money(c, v)).join(' · ') || '--'
}
function Calendar({ table, cur }: { table: Ledger; cur: string }) {
  const { ref, width } = useWidth(),
    { bind, tip } = useTip()
  const slots = width < 560 ? 6 : 12
  const grid = table.months
    .slice(0, slots)
    .map((month) => ({
      ...month,
      total: month.sums.get(cur) ?? 0,
      events: month.items.filter((v) => v.currency === cur).sort((a, b) => a.at - b.at),
    }))
  const high = Math.max(...grid.map((s) => s.total)),
    peak = grid.findIndex((s) => s.total === high),
    first = grid.findIndex((s) => s.total > 0)
  const w = width / slots,
    bar = Math.max(10, Math.min(28, w * 0.42))
  const names = grid.map(({ events }) =>
    events.length ? nameOf(events[0].node) + (events.length > 1 ? ' +' + (events.length - 1) : '') : '',
  )
  const fits = names.every((name) => name.replace(/[^\x00-\x7f]/g, 'aa').length * 6 < w - 6)
  return (
    <div ref={ref} className="ledger-chart" id="blCalendar">
      {width > 0 &&
        (high > 0 ? (
          <svg
            className="cal-svg"
            viewBox={`0 0 ${width} 186`}
            height={186}
            width={width}
            role="group"
            aria-label={`未来 ${slots} 个月续费金额（${cur}）`}
          >
            <line className="cal-axis" x1="0" x2={width} y1={132.5} y2={132.5} />
            {grid.map(({ total, events, month, year }, i) => {
              const x = w * (i + 0.5),
                h = (102 * total) / high,
                head = `${year} 年 ${month} 月 · ${total ? price(cur, total) : '无续费'}`
              return (
                <g
                  key={i}
                  className="cal-slot"
                  data-i={i}
                  tabIndex={0}
                  role="img"
                  aria-label={head + ' ' + names[i]}
                  {...bind(
                    <>
                      <b>{head}</b>
                      <ul>
                        {events.map((e) => (
                          <li key={e.node.id + e.at}>
                            <span>{nameOf(e.node)}</span>
                            <em>{utc(e.at).slice(5, 10)}</em>
                            <i>{price(cur, e.amount)}</i>
                          </li>
                        ))}
                      </ul>
                    </>,
                  )}
                >
                  <rect className="cal-hit" x={w * i} y="0" width={w} height={186} />
                  {total > 0 && <rect className="cal-bar" x={x - bar / 2} y={132 - h} width={bar} height={h} />}
                  {total > 0 && (i === first || i === peak) && (
                    <text className="cal-value" x={x} y={125 - h} textAnchor="middle">
                      {w < 64 ? +total.toFixed(2) : price(cur, total)}
                    </text>
                  )}
                  <text className="cal-month" x={x} y="149" textAnchor="middle">
                    {month}月
                  </text>
                  {events.length > 0 && (
                    <text className="cal-who" x={x} y="164" textAnchor="middle">
                      {fits ? names[i] : events.length + ' 台'}
                    </text>
                  )}
                  {(i === 0 || month === 1) && (
                    <text className="cal-year" x={x} y="179" textAnchor="middle">
                      {year}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        ) : (
          <p className="ledger-empty">{cur ? `未来 ${slots} 个月没有 ${cur} 续费` : '没有可推算的续费'}</p>
        ))}
      {tip}
    </div>
  )
}
function Mix({ table, cur }: { table: Ledger; cur: string }) {
  const breakdown = groups(table, cur).map((s, i) => ({
    ...s,
    label: s.other ? '其他' : s.group || '未分组',
    cls: s.other ? 'mix-other' : 'mix-' + i,
    who: s.members.map(nameOf).join('、'),
  }))
  const { bind, tip } = useTip()
  if (!breakdown.length) return <p className="ledger-empty">暂无可折算的计费节点</p>
  return (
    <div id="blMix">
      <div className="mix-bar" role="list" aria-label="月均构成">
        {breakdown.map((s) => {
          const label = `${s.label} · ${money(cur, s.amount)} · ${pct(s.percent)}`
          return (
            <span
              key={s.cls}
              role="listitem"
              className={'mix-seg ' + s.cls}
              tabIndex={0}
              aria-label={label}
              style={{ flexGrow: s.amount }}
              {...bind(
                <>
                  <b>{label}</b>
                  {s.who}
                </>,
              )}
            />
          )
        })}
      </div>
      <ul className="mix-legend">
        {breakdown.map((s) => (
          <li key={s.cls}>
            <i className={'mix-sw ' + s.cls} />
            <span title={s.who}>{s.label}</span>
            <b className="num">{money(cur, s.amount)}</b>
            <em className="num">{pct(s.percent)}</em>
          </li>
        ))}
      </ul>
      {tip}
    </div>
  )
}
const sorts = { exp: '按到期', cost: '按月均', region: '按地区' }
interface Props {
  nodes: Server[]
  poster: (id: string) => void
  now: number
}
export default function Billing({ nodes, poster, now }: Props) {
  const table = ledger(nodes, now),
    currencies = [...table.monthly.keys()]
  const [cur, select] = useChoice('billCur', currencies[0] || '', currencies)
  const [sort, order] = useChoice<string>('billSort', 'exp', Object.keys(sorts))
  const rows = [...table.rows].sort((a, b) => {
    if (sort === 'cost')
      return (a.plan?.currency ?? '~').localeCompare(b.plan?.currency ?? '~') || compare(a.monthly, b.monthly)
    if (sort === 'region') return (a.n.metadata.region ?? '').localeCompare(b.n.metadata.region ?? '', 'zh')
    return compare(a.term?.end ?? null, b.term?.end ?? null, true)
  })
  const nearest = table.nearest[0],
    paid = rows.filter((r) => !!r.monthly),
    expired = rows.filter((r) => r.left != null && r.left < 0).length
  function amountTile(map: Amounts, title: string, caption: string) {
    const [first, ...more] = [...map].map(([k, amount]) => money(k, amount))
    return <Tile ledger title={title} value={first || '--'} caption={caption} extra={more.join(' · ')} />
  }
  return (
    <section className="page on" id="pg-billing">
      <Heading en="LEDGER" sub="费用 · 周期 · 续期">
        账本
      </Heading>
      <div className="tiles ml-tiles" id="blTiles">
        {amountTile(table.monthly, '月均合计', `按周期折算 · ${paid.length} 台计费`)}
        {amountTile(table.annual, '年度估算', '月均 × 12 · 各币种分开，不换算')}
        <Tile
          ledger
          title="下次续费"
          value={nearest ? utc(nearest.at).slice(5, 10) : '--'}
          caption={
            nearest
              ? `${nameOf(nearest.node)}${table.nearest.length > 1 ? ' +' + (table.nearest.length - 1) : ''} · ${amounts(table.next)}`
              : '没有可推算的续费'
          }
        />
        {amountTile(
          table.remaining,
          '剩余价值',
          `${rows.filter((r) => r.value).length} 台 · 价格 × 剩余天数 ÷ 周期天数`,
        )}
        <Tile
          ledger
          title="30 天内续费"
          value={
            <>
              {table.soonCount}
              <small>台</small>
            </>
          }
          caption={table.soonCount ? '合计 ' + amounts(table.soon) : '未来 30 天没有续费'}
        />
      </div>
      <div className="ledger-grid">
        <section className="card ledger-panel">
          <header className="ledger-head">
            <div>
              <h2>续费日历</h2>
              <span>未来 12 个月 · UTC · {cur}</span>
            </div>
            {currencies.length > 1 && (
              <div className="pills mono" id="blCurrency" role="group" aria-label="续费日历币种">
                {currencies.map((k) => (
                  <button
                    key={k}
                    data-cur={k}
                    className={k === cur ? 'on' : ''}
                    aria-pressed={k === cur}
                    onClick={() => select(k)}
                  >
                    {k}
                  </button>
                ))}
              </div>
            )}
          </header>
          <Calendar table={table} cur={cur} />
        </section>
        <section className="card ledger-panel">
          <header className="ledger-head">
            <div>
              <h2>月均构成</h2>
              <span>按分组 · {cur}</span>
            </div>
          </header>
          <Mix table={table} cur={cur} />
        </section>
      </div>
      <div className="sec ledger-sec">
        <div className="sec-h">
          <div className="sec-t">
            <h2 className="zh">账单明细</h2>
            <span className="en">BILLING</span>
          </div>
          <div className="sec-ctl">
            <div className="pills" id="blSort" role="group" aria-label="账单排序">
              {Object.entries(sorts).map(([k, v]) => (
                <button key={k} data-s={k} onClick={() => order(k)} className={sort === k ? 'on' : ''}>
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="ledger-note">
          续费按当前周期持续使用估算 · 一次性计划不折算月均{expired > 0 && ` · 已过期 ${expired} 台`}
        </p>
        <div id="blBody" className="tbl-wrap ledger-table">
          {!rows.length ? (
            <div className="empty">暂无节点</div>
          ) : (
            <table className="tbl ledger-tbl">
              <thead>
                <tr>
                  {['节点', '周期 · 价格', '月均', '到期', '本周期', '剩余价值', '每核月均', ''].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ n, plan, monthly, perCore, term, value, left }) => {
                  const cur = plan?.currency ?? '',
                    state =
                      left != null && left < 0 ? 'expired' : left != null && left <= 7 ? 'soon' : 'normal',
                    href = detailLink(n.id)
                  const used =
                    plan?.price && term?.start != null
                      ? Math.max(0, Math.min(1, (now - term.start) / (term.end - term.start)))
                      : null
                  return (
                    <tr
                      key={n.id}
                      data-href={href}
                      className={'is-' + state}
                      onClick={(e) => {
                        if (!(e.target as HTMLElement).closest('a,button')) location.hash = href
                      }}
                    >
                      <td className="nm">
                        <Dot node={n} />
                        <a href={href}>{nameOf(n)}</a>
                        <span className="ledger-code" title={regionName(n.metadata.region || '--')}>
                          {n.metadata.region}
                        </span>
                      </td>
                      <td className="ledger-price">
                        {!plan ? (
                          '未定价'
                        ) : plan.price === 0 ? (
                          <span className="ledger-free">免费</span>
                        ) : (
                          periodNames[plan.cycle.period] + ' · ' + price(cur, plan.price)
                        )}
                      </td>
                      <td className={'ledger-month' + (monthly == null ? ' none' : '')}>
                        {money(cur, monthly)}
                      </td>
                      <td className="ledger-exp" title={utc(term?.end ?? null)}>
                        <span>{term ? utc(term.end).slice(0, 10) : '--'}</span>
                        <small className={'is-' + state}>
                          {left == null ? '无到期日' : left < 0 ? `已过期 ${-left} 天` : `剩 ${left} 天`}
                          {plan && plan.cycle.period !== 'one_time' && (
                            <span className={'ledger-auto ' + (plan.auto_renew ? 'on' : '')}>
                              {plan.auto_renew ? '自动续费' : '手动续费'}
                            </span>
                          )}
                        </small>
                      </td>
                      <td className="ledger-cycle">
                        {used == null ? (
                          '--'
                        ) : (
                          <>
                            <span className={'ledger-used is-' + state}>
                              <i style={{ width: 100 * used + '%' }} />
                            </span>
                            <small>本周期已用 {pct(100 * used, 0)}</small>
                          </>
                        )}
                      </td>
                      <td
                        className={'ledger-rv ' + (value ? 'hx-db' : '')}
                        style={{ '--v': value ? value.days / value.cycleDays : 0 } as CSSProperties}
                      >
                        {value ? (
                          <>
                            <span title={`${price(cur, value.price)} × ${value.days} ÷ ${value.cycleDays}`}>
                              {money(cur, value.amount)}
                            </span>
                            <small>
                              {value.days} / {value.cycleDays} 天
                            </small>
                          </>
                        ) : (
                          '--'
                        )}
                      </td>
                      <td className="ledger-core">
                        {money(cur, perCore)}
                        {perCore != null && <span className="ledger-unit"> / 核 · 月</span>}
                      </td>
                      <td className="ledger-act">
                        <button
                          className="ledger-poster"
                          data-poster={n.id}
                          aria-label={nameOf(n) + ' 的估算海报'}
                          onClick={() => poster(n.id)}
                        >
                          海报
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  )
}

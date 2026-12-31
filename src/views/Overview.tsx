import { useEffect, useRef, useState } from 'react'
import { query, type Server, type RequestKey, type RateSample } from '../contract/bling'
import { type Layout, type Settings, type Link, limits, outage } from '../contract/site'
import { groupOf, matches, nameOf, probes, reach, sortBy, watch } from '../domain/signal'
import { useHistory, useShifts } from '../state/history'
import { useChoice } from '../state/site'
import { Compact, Stage } from '../ui/Hero'
import { Loading } from '../ui/Common'
import { NodeCard } from '../ui/Node'
import { pad, clock } from '../art/format'

const views: Layout[] = ['medium', 'large', 'list', 'probe']
const labels = ['星阵', '星核', '回声', '探针']
const captions = [
  'STAR ARRAY / 核心资源巡航',
  'STELLAR CORE / 完整遥测',
  'SIGNAL ECHO / 最近1小时拨测',
  'PROBE / 紧凑全要素探针',
]
const sorts = {
  default: '默认排序',
  name: '名称',
  cpu: 'CPU 从高到低',
  ram: '内存从高到低',
  disk: '磁盘从高到低',
  load: '负载从高到低',
  speed: '网速从高到低',
  traffic: '累计流量从高到低',
  expiry: '最早到期',
}
interface Props {
  nodes: Server[]
  settings: Settings
  loaded: boolean
  link: Link
  attention: boolean
  targets?: Set<string>
  rates: (id: string) => readonly RateSample[]
}
export function Overview({ nodes, settings: s, loaded, link, attention, targets, rates }: Props) {
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState(attention ? 'attention' : 'all')
  const [selected, choose] = useChoice('group', '' as string)
  const [view, pick] = useChoice<Layout>('view', s.default_view, views)
  const [sort, setSort] = useChoice<string>('sort', 'default')
  const [crew, setCrew] = useChoice('core-crew', s.core_crew)
  const groups = [...new Set(nodes.map(groupOf).filter(Boolean))]
  const group = groups.includes(selected) ? selected : ''
  const layout = s.view_switch === 'on' ? view : 'probe',
    idx = views.indexOf(layout)
  const list = watch(nodes, limits(s)),
    concerns = new Set(list.map((c) => c.node.id))
  const section = useRef<HTMLDivElement>(null)
  function focus() {
    setSearch('')
    choose('')
    setFilter('attention')
    requestAnimationFrame(() =>
      section.current?.scrollIntoView({
        block: 'start',
        behavior: document.documentElement.dataset.motion === 'on' ? 'smooth' : 'instant',
      }),
    )
  }
  useEffect(() => {
    if (attention) focus()
  }, [attention])
  const shown = sortBy(
    nodes.filter(
      (n) =>
        (!group || group === groupOf(n)) &&
        matches(n, search) &&
        (filter === 'all' ||
          (filter === 'attention' && concerns.has(n.id)) ||
          (filter === 'online' && reach(n) === true) ||
          (filter === 'offline' && reach(n) === false)),
    ),
    sort,
  )
  const big = s.ui_skin === 'hud' && s.hero_style === 'big'
  const jobs: RequestKey[] = shown.flatMap((n) => [
    ...(layout === 'probe' || layout === 'large' ? [query(n.id, 'resources', 1)] : []),
    ...(layout === 'probe' || layout === 'list'
      ? probes(n)
          .filter((p) => !targets || targets.has(p.target))
          .map((p) => query(n.id, 'probes', 1, p.target))
      : []),
  ])
  if (!big) jobs.push(...nodes.map((n) => query(n.id, 'resources', 24)))
  const { read, refresh } = useHistory(jobs)
  useShifts(layout === 'large' && crew === 'on' ? shown : [])
  const names = new Map<string, number>()
  for (const n of nodes) names.set(nameOf(n), 1 + (names.get(nameOf(n)) ?? 0))
  const hero = { settings: s, watch: list, nodes, loaded, link }
  const pending = jobs.some((j) => read(j).busy),
    generated = Math.max(...jobs.map((k) => read(k).value?.meta.generated_at_ms ?? 0))
  return (
    <>
      {big && <Stage {...hero} />}
      <section className="page on" id="pg-dashboard">
        <Compact {...hero} read={read} focus={focus} />
        {s.announce_text && (
          <div className="notice card" id="notice">
            {s.announce_text}
          </div>
        )}
        <div className="sec" ref={section} id="directory">
          <div className="sec-h">
            <div className="sec-t">
              <h2>节点阵列</h2>
              <span className="en">Node directory</span>
              <span className="n" id="nCount">
                {loaded ? pad(shown.length) : '--'}
              </span>
            </div>
            <div className="sec-ctl">
              <div className="pills" id="groupTabs">
                {['', ...groups].map((g) => (
                  <button key={g} data-g={g} className={group === g ? 'on' : ''} onClick={() => choose(g)}>
                    {g || '全部'}
                  </button>
                ))}
              </div>
              <input
                className="search"
                id="search"
                type="search"
                aria-label="搜索节点、地区或系统"
                placeholder="搜索节点 / 地区"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="status-select"
                id="statusFilter"
                aria-label="节点状态"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">全部状态</option>
                <option value="online">在线</option>
                <option value="offline">离线</option>
                <option value="attention">需要关注</option>
              </select>
              <select
                className="status-select"
                id="nodeSort"
                aria-label="节点排序"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                {Object.entries(sorts).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {s.view_switch === 'on' && (
                <div className="pills view-switch" id="viewSeg" role="group" aria-label="节点视图">
                  {views.map((v, i) => (
                    <button
                      key={v}
                      data-v={v}
                      title={captions[i]}
                      aria-pressed={layout === v}
                      className={layout === v ? 'on' : ''}
                      onClick={() => pick(v)}
                    >
                      {labels[i]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="view-caption">
            <span id="viewCaption">{captions[idx]}</span>
            {layout === 'large' && (
              <div id="coreControls">
                <button
                  id="coreCrewToggle"
                  aria-pressed={crew === 'on'}
                  onClick={() => setCrew(crew === 'on' ? 'off' : 'on')}
                >
                  值班员：{crew === 'on' ? '开' : '关'}
                </button>
              </div>
            )}
            {layout === 'list' && (
              <div id="echoControls">
                <span id="echoSync">
                  {pending ? '正在接收回声' : generated > 0 ? clock(new Date(generated)) + ' 同步' : ''}
                </span>
                <button id="echoRefresh" onClick={refresh}>
                  刷新拨测 ↻
                </button>
              </div>
            )}
          </div>
          {layout === 'list' && (
            <div className="echo-trend-key">
              <span>
                <i className="key-stable" />
                稳定
              </span>
              <span>
                <i className="key-unstable" />
                抖动
              </span>
              <span>
                <i className="key-lost" />
                丢包
              </span>
              <span>
                <i className="key-missing" />
                无样本
              </span>
              <small>
                高度表示延迟 · <a href="#/stability">选择目标 ↗</a>
              </small>
            </div>
          )}
          <div id="nodes">
            {shown.length ? (
              <div key={layout} className={'grid nodes-' + layout}>
                {shown.map((n, index) => (
                  <NodeCard
                    key={n.id}
                    {...{
                      n,
                      index,
                      read,
                      layout,
                      settings: s,
                      crew: crew === 'on',
                      targets,
                      duplicate: names.get(nameOf(n))! > 1,
                      samples: rates(n.id),
                    }}
                  />
                ))}
              </div>
            ) : !loaded && link !== 'lost' && link !== 'denied' ? (
              <Loading large />
            ) : (
              <div className="empty">
                {!loaded
                  ? outage[link === 'denied' ? 'denied' : 'lost']
                  : !nodes.length
                    ? '暂无节点'
                    : '没有匹配的节点'}
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  )
}

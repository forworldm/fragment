import { useLayoutEffect, useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import type { Server, Probe } from '../contract/bling'
import type { SshTabView } from '../contract/terminal'
import { detailLink } from '../contract/site'
import { nameOf, percent, groupOf, reach, stats, uptime } from '../domain/signal'
import { HomeScene } from '../art/home/scene'
import {
  activity,
  expiry,
  lampTone,
  plantStage,
  PLANT_LABEL,
  roomNight,
  snackLevel,
  SNACK_LABEL,
} from '../art/home/facts'
import { ms, pct, runtime, speed } from '../art/format'
import { MOOD_LABEL, moodOf, trackOf } from '../theatre/behavior'
import { characterOf } from '../theatre/cast'
import { listen } from '../theatre/events'
import { remoteCue } from '../theatre/remote'
import { MOMENTS } from '../theatre/script'
import { moodClass, useScene, useSceneTip } from './Scene'

interface Props {
  n: Server
  nodes: Server[]
  lines: Probe[]
  moving: boolean
  duty: boolean
  dark: boolean
  remote: SshTabView | null
  tabs: number
  connect: () => void
}
export function Home({ n, nodes, lines, moving, duty, dark, remote, tabs, connect }: Props) {
  const { scene, canvas } = useScene(HomeScene, moving),
    tip = useSceneTip('homeTip'),
    pokes = useRef(0)
  const now = Date.now(),
    mood = moodOf(n.id, now),
    c = characterOf(n.id),
    online = reach(n) !== false
  const neighbors =
    mood === 'idle'
      ? nodes.filter(
          (other) =>
            other.id !== n.id &&
            groupOf(other) === groupOf(n) &&
            moodOf(other.id, now) === 'idle' &&
            characterOf(other.id) !== c,
        )
      : []
  const guest = neighbors[Math.floor(now / 600000) % neighbors.length]
  const alert = trackOf(n.id).alertSince
  const visit = !online ? 'offline' : mood === 'call' && alert != null && now - alert >= 300000 ? 'call' : null
  const rate = n.status.network.traffic.rate
  useLayoutEffect(() => {
    const home = scene.current!
    home.setNode(n)
  }, [n, scene])
  useLayoutEffect(() => {
    if (online && rate.tx != null && rate.rx != null) scene.current!.pushNet(rate.tx, rate.rx)
  }, [n.id, n.client_timestamp, online, rate.tx, rate.rx, scene])
  useLayoutEffect(() => {
    const home = scene.current!
    home.lamps = lines.slice(0, 6)
    home.setCompany(guest?.id ?? null, visit)
  }, [lines, guest, visit, scene])
  useEffect(
    () =>
      listen((e) => {
        if (e.initial) return
        if (e.nodeId === n.id) scene.current?.say('owner', MOMENTS[e.kind].line)
        else if (e.nodeId === guest?.id) scene.current?.say('guest', MOMENTS[e.kind].line)
      }),
    [n.id, guest?.id, scene],
  )
  const phase = remote?.phase,
    heard = useRef(phase)
  useLayoutEffect(() => {
    scene.current!.remote = { tabs, live: phase === 'ready' }
  }, [tabs, phase, scene])
  useEffect(() => {
    const before = heard.current
    heard.current = phase
    if (
      online &&
      remote &&
      before !== phase &&
      ['ready', 'retry_wait', 'disconnected', 'ended'].includes(phase!)
    )
      scene.current?.say('owner', remoteCue(remote).line)
  }, [phase])
  const job = mood === 'idle' ? activity(now, n.id.length, !!guest) : mood
  const doing = {
    offline: '断电了，在沙发上睡着',
    call: '转过身来接领导电话',
    busy: '坐在书桌前埋头苦干，冒汗',
    alert: '坐在书桌前埋头苦干，冒汗',
    work: '坐在书桌前打字',
    out: '出门了（去洗手间或转转），书桌暂离，屏幕照常',
    snack: '在沙发上吃零食',
    game: '在沙发上打游戏',
    tv: '在沙发上看电视',
  }[job]
  const age = uptime(n),
    snack = snackLevel(n),
    date = expiry(n)
  const facts: Record<string, [string, ReactNode]> = {
    owner: [c.name, doing],
    monitors: [
      '显示器',
      online
        ? `CPU ${pct(n.status.resources.cpu.total_pct)} · 内存 ${pct(percent(n, 'memory'), 0)} · 磁盘 ${pct(percent(n, 'disk'), 0)} · ↑ ${speed(rate.tx)} ↓ ${speed(rate.rx)}`
        : '停电，屏幕全黑',
    ],
    lamps: [
      '网络面板',
      !online ? (
        '停电，灯灭'
      ) : !lines.length ? (
        n.status.ping_probes.length ? (
          '未选择线路'
        ) : (
          '未配置拨测'
        )
      ) : (
        <>
          {lines.map((p) => {
            const { loss, latency } = stats(p)
            return (
              <span key={p.target} className={'hl-' + lampTone(p)}>
                {p.target} {loss === 100 ? '全丢' : ms(latency)}
                {loss != null && loss > 0 && ` · 丢包 ${pct(loss, 2)}`}{' '}
              </span>
            )
          })}
          {lines.length > 6 && <small>只有前 6 条有灯</small>}
        </>
      ),
    ],
    phone: ['座机', mood === 'call' ? '响个不停：CPU 持续超过告警阈值，领导来电' : '安静'],
    tv: [
      '电视',
      job === 'game'
        ? '开着，在打游戏（空闲中）'
        : job === 'tv'
          ? '开着，在看节目（空闲中）'
          : '关着，空闲时才开',
    ],
    plant: [
      '盆栽',
      age == null
        ? '运行时长未知'
        : `已运行 ${runtime(age)} · ${PLANT_LABEL[plantStage(age)]}（重启后重新发芽）`,
    ],
    snacks: [
      '零食柜',
      snack.used == null
        ? n.service_plan.traffic
          ? '本周期用量未知'
          : '未设流量配额，零食常满'
        : `流量已用 ${pct(snack.used, 0)} · ${SNACK_LABEL[snack.frame]}`,
    ],
    calendar: ['挂历', date.label + (date.urgent && date.days >= 0 ? ' · 房租快到期' : '')],
    window: ['窗外', dark ? '夜晚，深色配色' : (roomNight(false) ? '夜晚' : '白天') + '，按你的本地时间'],
  }
  if (guest) facts.guest = ['串门', `${nameOf(guest)} 的${characterOf(guest.id).name}也闲着，来一起打游戏`]
  function point(e: MouseEvent<HTMLCanvasElement>, click = false) {
    const hit = scene.current!.hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY)
    if (click && hit === 'owner' && online)
      scene.current?.say('owner', c.poke[pokes.current++ % c.poke.length], 3000)
    else if (click && hit === 'guest' && guest) location.hash = detailLink(guest.id)
    else if (click && hit === 'muse') location.hash = '/'
    else if (click && hit?.startsWith('mon-')) {
      tip.hide()
      connect()
    } else if (hit === 'owner')
      tip.show(
        e,
        <>
          <b>{c.name}</b>
          {MOOD_LABEL[mood]} · 点一下戳戳 TA
        </>,
      )
    else if (hit === 'guest' && guest)
      tip.show(
        e,
        <>
          <b>{characterOf(guest.id).name}</b>来自 {nameOf(guest)}，点一下去 TA 家
        </>,
      )
    else if (hit === 'muse')
      tip.show(
        e,
        <>
          <b>纳米缪斯</b>来家访的领导 · 点一下看待关注节点
        </>,
      )
    else {
      const screen = !!hit?.startsWith('mon-'),
        f = hit && facts[screen ? 'monitors' : hit]
      tip.show(
        e,
        f ? (
          <>
            <b>{f[0]}</b>
            {f[1]}
            {screen && ` · 点一下${tabs ? '回到' : '打开'} SSH 终端`}
          </>
        ) : null,
        screen,
      )
    }
  }
  return (
    <div className="home card">
      <div className="home-h" id="homeHead">
        <div>
          <b>
            {nameOf(n)} · {c.name}的家
          </b>
          <span>{c.personality} · 家里的东西都对应这台服务器的真实数据</span>
        </div>
        <div className="home-h-r">
          <em className={'dp-mood ' + moodClass(mood)}>{MOOD_LABEL[mood]}</em>
          {duty && <a href="#/duty">去值班室 ↗</a>}
        </div>
      </div>
      <div className="home-canvas-wrap">
        <canvas
          id="homeCanvas"
          ref={canvas}
          role="img"
          aria-label={`${c.name}的家：${nameOf(n)} 的状态画面`}
          onMouseMove={(e) => point(e)}
          onMouseLeave={tip.hide}
          onClick={(e) => point(e, true)}
        />
        {tip.tooltip}
      </div>
      <ul className="home-legend" id="homeLegend">
        {Object.entries(facts).map(([k, [name, value]]) => (
          <li key={k} data-k={k}>
            <span>{name}</span>
            <b>{value}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

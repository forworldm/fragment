import { useState, useRef, useEffect, useLayoutEffect, type MouseEvent } from 'react'
import type { Server } from '../contract/bling'
import { detailLink } from '../contract/site'
import { uptime, reach, percent, nameOf } from '../domain/signal'
import { clock, pad, pct, runtime, speed } from '../art/format'
import { buildRooms, type Room } from '../art/duty/layout'
import { DutyScene } from '../art/duty/scene'
import { characterOf, changeRole } from '../theatre/cast'
import { CHARACTERS } from '../theatre/characters'
import { moodOf, MOOD_LABEL, type Mood } from '../theatre/behavior'
import { found, listen, log } from '../theatre/events'
import { MOMENTS, type MomentKind } from '../theatre/script'
import { useChoice } from '../state/site'
import { useShifts } from '../state/history'
import { Face, Heading } from '../ui/Common'
import { moodClass, useScene, useSceneTip } from '../ui/Scene'

const roomOnline = (room: Room) => room.nodes.filter((n) => reach(n)).length
const kinds = Object.keys(MOMENTS) as MomentKind[]
const moods: Mood[] = ['work', 'busy', 'alert', 'call', 'idle', 'offline']
function Panel({ n, room, onChange }: { n?: Server; room: Room; onChange: (key: string) => void }) {
  if (!n)
    return (
      <>
        <div className="duty-h">
          <h3>本房间</h3>
          <span>OVERVIEW</span>
        </div>
        <div className="dp-moods">
          {moods.map((m) => {
            const count = room.nodes.filter((v) => moodOf(v.id) === m).length
            return count ? (
              <span className={moodClass(m)} key={m}>
                <i />
                {MOOD_LABEL[m]}
                <b className="num">{count}</b>
              </span>
            ) : null
          })}
        </div>
        <p className="dp-hint">
          {room.nodes.length ? '点画面里的值班员，或从工位表里选一位。' : '还没有节点，值班室空着。'}
        </p>
      </>
    )
  const c = characterOf(n.id),
    m = moodOf(n.id),
    r = n.status.network.traffic.rate
  const values = {
    CPU: pct(n.status.resources.cpu.total_pct),
    内存: pct(percent(n, 'memory')),
    磁盘: pct(percent(n, 'disk')),
    上行: speed(r.tx),
    下行: speed(r.rx),
    运行: runtime(uptime(n)),
  }
  return (
    <>
      <div className="dp-top">
        <span className="duty-face lg">
          <Face person={c} />
        </span>
        <div className="dp-id">
          <b>{nameOf(n)}</b>
          <span>
            {c.name} · {c.personality}
          </span>
        </div>
        <em className={'dp-mood ' + moodClass(m)}>{MOOD_LABEL[m]}</em>
      </div>
      {reach(n) === false ? (
        <p className="dp-hint">节点离线，工位熄屏。恢复在线后 {c.name} 会自己醒来。</p>
      ) : (
        <div className="dp-stats">
          {Object.entries(values).map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <b className="num">{v}</b>
            </div>
          ))}
        </div>
      )}
      <q className="dp-quote">{c.quote}</q>
      <a className="dp-link" href={detailLink(n.id)}>
        查看节点详情 ↗
      </a>
      <div className="dp-cast-h">
        换个搭档 <small>只改外观，不影响节点数据</small>
      </div>
      <div className="dp-cast">
        {CHARACTERS.map((x) => (
          <button
            key={x.key}
            data-cast={x.key}
            className={c === x ? 'on' : ''}
            aria-label={'换成' + x.name}
            aria-pressed={c === x}
            title={x.name + ' · ' + x.personality}
            onClick={() => onChange(x.key)}
          >
            <span className="duty-face">
              <Face person={x} />
            </span>
            <span>{x.name}</span>
          </button>
        ))}
      </div>
    </>
  )
}
function Journal({ select, nodes }: { select: (id: string) => void; nodes: Server[] }) {
  return (
    <div className="duty-lower">
      <div className="card duty-panel duty-panel-log">
        <div className="duty-h">
          <h3>值班日志</h3>
          <span>REAL EVENTS</span>
        </div>
        <ol className="duty-log" id="dutyLog">
          {log.length ? (
            log.slice(0, 24).map((e, i) => (
              <li key={i}>
                <button
                  data-pick={e.nodeId}
                  disabled={!nodes.some((n) => n.id === e.nodeId)}
                  onClick={() => select(e.nodeId)}
                >
                  <time className="num">{clock(new Date(e.at))}</time>
                  <span className="dl-kind">{MOMENTS[e.kind].title}</span>
                  <span className="dl-text">{e.text}</span>
                </button>
              </li>
            ))
          ) : (
            <li className="dp-hint">今天还很安静。</li>
          )}
        </ol>
      </div>
      <div className="card duty-panel duty-panel-book">
        <div className="duty-h">
          <h3>小剧场图鉴</h3>
          <span id="dutyBookCount">
            已发现 {kinds.filter((k) => !!found[k]).length} / {kinds.length}
          </span>
        </div>
        <div className="duty-book" id="dutyBook">
          {kinds.map((k) => {
            const line = MOMENTS[k],
              d = found[k]
            return d ? (
              <div className="db-item got" key={k} title={new Date(d.first).toLocaleString()}>
                <b>{line.title}</b>
                <span>“{line.line}”</span>
                <em>
                  {line.hint} · {d.count} 次
                </em>
              </div>
            ) : (
              <div key={k} className="db-item">
                <b>？？？</b>
                <span>{line.hint}</span>
                <em>尚未发现</em>
              </div>
            )
          })}
        </div>
        <p className="duty-fine">图鉴只保存在这台设备的浏览器里。</p>
      </div>
    </div>
  )
}
export default function Duty({ nodes, moving }: { nodes: Server[]; moving: boolean }) {
  useShifts(nodes)
  const { canvas, scene } = useScene(DutyScene, moving),
    tip = useSceneTip('dutyTip')
  const rooms = buildRooms(nodes)
  const [chosen, setRoom] = useChoice<string>('duty-room', 'all'),
    [picked, pick] = useState<string | null>(null)
  const [, repaint] = useState(0),
    pokes = useRef(0)
  const room = rooms.find((r) => r.id === chosen) ?? rooms[0],
    active = room.nodes.find((n) => n.id === picked)
  useLayoutEffect(() => {
    const renderer = scene.current!
    renderer.setRoom(room)
    renderer.selected = active?.id ?? null
  }, [scene, nodes, room.id, active])
  useEffect(
    () =>
      listen((e) => {
        if (!e.initial) scene.current?.say(e.nodeId, MOMENTS[e.kind].line)
      }),
    [scene],
  )
  function select(id: string | null) {
    if (id && id === active?.id && reach(active)) {
      const lines = characterOf(id).poke
      scene.current?.say(id, lines[pokes.current++ % lines.length], 3000)
    }
    pick(id)
  }
  function point(e: MouseEvent<HTMLCanvasElement>, click = false) {
    const hit = scene.current!.hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY)
    if (click) {
      if (hit?.muse) location.hash = '/?attention=1'
      else select(hit?.id ?? null)
    } else if (hit?.muse)
      tip.show(
        e,
        <>
          <b>纳米缪斯</b>正在巡视 · 点一下看需要关注的节点
        </>,
      )
    else {
      const n = room.nodes.find((n) => n.id === hit?.id)
      if (!n) {
        tip.show(e, null)
        return
      }
      const where = { desk: '', chat: ' · 串门聊天中', out: ' · 去洗手间了', away: ' · 暂离工位' }[
        scene.current!.where(n.id)
      ]
      tip.show(
        e,
        <>
          <b>{nameOf(n)}</b>
          {characterOf(n.id).name} · {MOOD_LABEL[moodOf(n.id)]}
          {where}
        </>,
      )
    }
  }
  return (
    <section className="page on" id="pg-duty">
      <Heading en="DUTY ROOM" sub="一个分组一间房">
        值班室
      </Heading>
      <div className="duty-floor" id="dutyFloor" role="tablist" hidden={rooms.length < 2}>
        {rooms.map((r) => (
          <button
            key={r.id}
            data-room={r.id}
            className={r === room ? 'on' : ''}
            aria-selected={r === room}
            role="tab"
            onClick={() => {
              setRoom(r.id)
              pick(null)
            }}
          >
            <span className="df-name">
              {r.title} <small>{r.part}</small>
            </span>
            <span className="df-meta">
              {roomOnline(r)}/{r.nodes.length} 在岗 · {r.type.name}
            </span>
            <span className="df-dots">
              {r.nodes.map((n) => (
                <i key={n.id} className={moodClass(moodOf(n.id))} />
              ))}
            </span>
          </button>
        ))}
      </div>
      <div className="duty-body">
        <div className="duty-main">
          <div className="duty-stage card">
            <div className="duty-stage-h">
              <div>
                <b id="dutyRoomName">
                  {room.title} {room.part}
                </b>
                <span id="dutyRoomMeta">
                  {room.type.name} · {room.type.capacity} 工位 · {roomOnline(room)}/{room.nodes.length} 在岗
                  {room.type.capacity > room.nodes.length
                    ? ' · 空位 ' + (room.type.capacity - room.nodes.length)
                    : ''}
                </span>
              </div>
              <span className="duty-legend">
                <i className="m-work" />
                工作 <i className="m-busy" />
                吃紧 <i className="m-alert" />
                告警 <i className="m-idle" />
                摸鱼 <i className="m-offline" />
                离线
              </span>
            </div>
            <div className="duty-canvas-wrap">
              <canvas
                ref={canvas}
                id="dutyCanvas"
                role="img"
                aria-label={'值班室 · ' + room.title}
                onMouseMove={(e) => point(e)}
                onMouseLeave={tip.hide}
                onClick={(e) => point(e, true)}
              />
              {tip.tooltip}
            </div>
            <p className="duty-note">
              <span className="duty-swipe">左右滑动看整间屋子。</span>点一位值班员查看节点；再点一下可以戳戳
              TA。互动只是装饰，不会影响服务器。
            </p>
          </div>
          <aside className="duty-side">
            <div id="dutyPick" className="card duty-pick" aria-live="polite">
              <Panel
                room={room}
                n={active}
                onChange={(key) => {
                  if (!active) return
                  changeRole(active.id, key)
                  scene.current?.say(active.id, characterOf(active.id).quote, 3500)
                  repaint((v) => v + 1)
                }}
              />
            </div>
            <div className="card duty-panel">
              <div className="duty-h">
                <h3>工位表</h3>
                <span>ROSTER</span>
              </div>
              <ol className="duty-roster" id="dutyRoster">
                {room.nodes.map((n, i) => {
                  const mood = moodOf(n.id)
                  return (
                    <li key={n.id}>
                      <button
                        data-pick={n.id}
                        className={`${moodClass(mood)} ${n === active ? 'on' : ''}`}
                        onClick={() => select(n.id)}
                      >
                        <span className="dr-desk num">{pad(i + 1)}</span>
                        <i />
                        <span className="dr-name">{nameOf(n)}</span>
                        <span className="dr-who">{characterOf(n.id).name}</span>
                        <span className="dr-mood">{MOOD_LABEL[mood]}</span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </div>
          </aside>
        </div>
        <Journal
          nodes={nodes}
          select={(id) => {
            if (!room.nodes.some((n) => n.id === id))
              setRoom(rooms.find((r) => r.nodes.some((n) => n.id === id))!.id)
            select(id)
            canvas.current?.scrollIntoView({ block: 'center', behavior: moving ? 'smooth' : 'instant' })
          }}
        />
      </div>
    </section>
  )
}

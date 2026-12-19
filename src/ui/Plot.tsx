import { useLayoutEffect, useRef, useState, createContext, useContext, type ReactNode } from 'react'
import type { Kind, Reading, RecordState } from '../contract/bling'
import { colorOf, paint, valueLabel, type Model, type Trace } from '../art/plot'
import { time, utc } from '../art/format'
import { known } from '../domain/timeline'
import { Feedback, Indicator } from './Common'

const Cursor = createContext<{ at: Reading; set: (t: Reading) => void } | null>(null)
export function Sync({ children }: { children: ReactNode }) {
  const [at, set] = useState<Reading>(null)
  return <Cursor.Provider value={{ at, set }}>{children}</Cursor.Provider>
}

export function Graph(props: Model & { name: string; id?: string }) {
  const ref = useRef<HTMLCanvasElement>(null),
    tip = useRef<HTMLDivElement>(null)
  const bounds = useRef<ReturnType<typeof paint>>(undefined)
  const [local, setLocal] = useState<Reading>(null)
  const group = useContext(Cursor),
    at = group ? group.at : local,
    set = group ? group.set : setLocal
  const { axis, lines, unit } = props,
    { from_ms, to_ms } = axis.meta
  const active = at != null && at >= from_ms && at < to_ms ? at : null
  useLayoutEffect(() => {
    const canvas = ref.current!,
      el = tip.current!
    function draw() {
      bounds.current = paint(canvas, props, active)
      const x = bounds.current?.left ?? 0
      el.style.left =
        Math.max(
          0,
          Math.min(
            canvas.clientWidth - el.offsetWidth,
            x + 12 + el.offsetWidth > canvas.clientWidth ? x - 12 - el.offsetWidth : x + 12,
          ),
        ) + 'px'
    }
    const obs = new ResizeObserver(draw),
      theme = new MutationObserver(draw)
    obs.observe(canvas)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-aesthetic', 'data-theme'],
    })
    draw()
    return () => {
      obs.disconnect()
      theme.disconnect()
    }
  }, [props, active])
  return (
    <div className="cv" id={props.id}>
      <canvas
        ref={ref}
        tabIndex={0}
        aria-label={`${props.name} · 使用左右键查看数据`}
        role="img"
        onPointerMove={(e) => {
          if (bounds.current) set(bounds.current.time(e.nativeEvent.offsetX))
        }}
        onPointerDown={(e) => {
          if (bounds.current) set(bounds.current.time(e.nativeEvent.offsetX))
        }}
        onPointerLeave={() => set(null)}
        onBlur={() => set(null)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            set(null)
            return
          }
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
          e.preventDefault()
          const end = to_ms - axis.step
          set(
            e.key === 'Home'
              ? from_ms
              : e.key === 'End' || active == null
                ? end
                : Math.min(end, Math.max(from_ms, active + (e.key === 'ArrowRight' ? 1 : -1) * axis.step)),
          )
        }}
      />
      <div ref={tip} className="tip" hidden={active == null} style={{ opacity: 1, top: 10 }}>
        {active != null && (
          <>
            <div className="t">{axis.dates?.get(active) ?? time(active)}</div>
            {lines.map((line) => {
              const v = line.points.find(([t]) => t === active)?.[1] ?? null
              const band = line.band?.find(([t]) => t === active)
              return (
                <div key={line.label}>
                  <i style={{ background: colorOf(line.color) }} />
                  {line.label} {valueLabel(v, unit)}{' '}
                  {band && (known(band[1]) || known(band[2]))
                    ? `(${valueLabel(band[1], unit)} ~ ${valueLabel(band[2], unit)})`
                    : ''}
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}
interface PlotProps extends Omit<Model, 'axis'> {
  title: string
  code: string
  axis?: Model['axis']
  state: RecordState<Kind>
  wide?: boolean
  id?: string
  probe?: boolean
}
export function Plot({ title, code, axis, lines, state, unit, wide, bars, id, probe }: PlotProps) {
  const [hidden, toggle] = useState<string[]>([])
  const enabled = lines.filter((l) => !hidden.includes(l.label))
  const visible = enabled.length ? enabled : lines
  const last = lines.length === 1 ? lines[0].points.at(-1)?.[1] : null
  const hasData = visible.some((l) =>
    l.points.some(([t, v]) => known(v) && axis && t >= axis.meta.from_ms && t < axis.meta.to_ms),
  )
  return (
    <section className={'cc card' + (wide ? ' wide' : '')} data-chart={id || code}>
      <div className="cc-h">
        <h3>{title}</h3>
        <span className="en">{code}</span>
        <Indicator state={state} />
        <span className="now">{known(last) && valueLabel(last, unit)}</span>
      </div>
      {lines.length > 1 && (
        <div className="lg">
          {lines.map((l: Trace) => (
            <button
              key={l.label}
              aria-pressed={visible.includes(l)}
              title={l.label + ' · 双击独显'}
              onClick={() =>
                toggle(
                  visible.includes(l)
                    ? visible.length === 1
                      ? []
                      : [...hidden, l.label]
                    : hidden.filter((k) => k !== l.label),
                )
              }
              onDoubleClick={() => toggle(lines.filter((v) => v !== l).map((v) => v.label))}
            >
              <i style={{ background: colorOf(l.color) }} />
              {l.label}
            </button>
          ))}
          {hidden.length > 0 && <button onClick={() => toggle([])}>全部</button>}
        </div>
      )}
      {axis && hasData ? (
        <Graph {...{ axis, lines: visible, unit, bars, id, name: title }} />
      ) : (
        <div className="cv loading">
          {state.value?.data.points.length ? '暂无有效读数' : <Feedback state={state} probe={probe} />}
        </div>
      )}
      {axis && (
        <div className="plot-caption" title={'生成于 ' + utc(axis.meta.generated_at_ms)}>
          {axis.dates
            ? `${axis.dates.values().next().value ?? ''} ~ ${[...axis.dates.values()].at(-1) ?? ''}`
            : `${time(axis.meta.from_ms)} ~ ${time(axis.meta.to_ms)}`}
        </div>
      )}
    </section>
  )
}

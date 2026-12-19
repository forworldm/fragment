import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Server } from '../contract/bling'
import { portrait, type Settings } from '../contract/site'
import { nameOf } from '../domain/signal'
import { valuation } from '../domain/ledger'
import { saved, put } from '../platform/storage'
import { day, money, pct, price } from '../art/format'
import { drawPoster } from '../art/poster/classic'
import { drawHudPoster } from '../art/poster/hud'

const load = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
const number = (s: string) => (s.trim() && Number.isFinite(+s) && +s >= 0 ? +s : null)
export default function Poster({ n, settings, close }: { n: Server; settings: Settings; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null),
    canvas = useRef<HTMLCanvasElement>(null)
  const cur = n.service_plan.payment?.currency ?? '',
    key = 'pst-rate-' + cur
  const [exchange, edit] = useState(() => saved(key, { to: '', rate: '' }))
  const [date, setDate] = useState(() => day(new Date())),
    [ask, setAsk] = useState('')
  const [image, setImage] = useState<HTMLImageElement | null>(),
    [message, say] = useState('')
  const input = {
    at: date ? new Date(date + 'T00:00:00') : new Date(),
    to: exchange.to,
    rate: number(exchange.rate),
    ask: number(ask),
  }
  const result = valuation(n, input)
  const why = {
    'no-plan': '未填写价格',
    free: '免费节点，没有剩余价值',
    once: '一次性付费，不按周期折算',
    outside: '当前周期已结束或没有到期日',
  }[result.reason]
  const { r, value, shown, premium, premiumPct } = result
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    document.documentElement.classList.add('pst-open')
    return () => {
      d.close()
      document.documentElement.classList.remove('pst-open')
    }
  }, [])
  useEffect(() => {
    let mounted = true
    const standard = './char-awake-cutout.webp'
    const source = portrait(settings, true)
    void (async () => {
      const img = (await load(source)) ?? (source !== standard ? await load(standard) : null)
      if (mounted) setImage(img)
    })()
    return () => {
      mounted = false
    }
  }, [settings])
  useEffect(() => {
    put(key, JSON.stringify(exchange))
  }, [key, exchange])
  useLayoutEffect(() => {
    const draw = () => {
      if (!canvas.current) return
      const render = settings.ui_skin === 'hud' ? drawHudPoster : drawPoster
      render(canvas.current, n, settings, input, { ...result, why }, image ?? null)
    }
    draw()
    let active = true
    void document.fonts.ready.then(() => {
      if (active) draw()
    })
    return () => {
      active = false
    }
  }, [input, n, image, result, settings, why])
  async function save(copy: boolean) {
    if (!date) {
      say('请选择估算日期')
      return
    }
    try {
      const blob = new Promise<Blob>((resolve, reject) =>
        canvas.current!.toBlob((b) => (b ? resolve(b) : reject()), 'image/png'),
      )
      if (copy) {
        if (!navigator.clipboard?.write || !window.ClipboardItem) {
          say('当前浏览器不支持复制图片，请下载 PNG')
          return
        }
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        say('已复制图片')
      } else {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(await blob)
        a.download = `NanoMuse-${nameOf(n).replace(/[\\/:*?"<>|\s]+/g, '_')}-估算-${date}.png`
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
        say('已生成 1920 × 1080 PNG')
      }
    } catch {
      say(copy ? '复制失败，请下载 PNG' : '图片导出失败，请重试')
    }
  }
  return (
    <dialog
      ref={ref}
      className="pst"
      aria-labelledby="pstTitle"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="pst-head">
        <div>
          <span className="kicker">
            <i />
            ESTIMATE
          </span>
          <h2 id="pstTitle">估算海报</h2>
          <p id="pstSub">{nameOf(n)}</p>
        </div>
        <button className="pst-x" data-act="close" aria-label="关闭" onClick={close}>
          ×
        </button>
      </div>
      <div className="pst-body">
        <div className="pst-view">
          <canvas id="pstCv" ref={canvas} width="1920" height="1080" role="img" aria-label="估算海报预览" />
        </div>
        <form
          className="pst-form"
          id="pstForm"
          autoComplete="off"
          onSubmit={(e) => e.preventDefault()}
          onInput={() => say('')}
        >
          <label>
            <span>估算日期</span>
            <input type="date" name="at" value={date} required onChange={(e) => setDate(e.target.value)} />
          </label>
          <fieldset>
            <legend>换算（可选）</legend>
            <label>
              <span>换算成</span>
              <input
                name="to"
                maxLength={8}
                placeholder="如 CNY 或 ¥"
                value={exchange.to}
                onChange={(e) => edit({ ...exchange, to: e.target.value })}
              />
            </label>
            <label>
              <span id="pstFrom">1 {cur || '--'} =</span>
              <input
                name="rate"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                placeholder="汇率"
                value={exchange.rate}
                onChange={(e) => edit({ ...exchange, rate: e.target.value })}
              />
            </label>
            <p className="pst-hint">汇率自己填，不联网查询；只记在这个浏览器里。</p>
          </fieldset>
          <label>
            <span>出价（可选）</span>
            <input
              name="ask"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              placeholder="打算转手的价格"
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
            />
          </label>
          <dl className="pst-sum" id="pstSum">
            {r ? (
              <>
                <dt>剩余天数</dt>
                <dd>
                  {r.days} 天 <small>到 {day(r.expiry)}</small>
                </dd>
                <dt>剩余价值</dt>
                <dd>
                  {money(cur, r.amount)}{' '}
                  <small>
                    {price(cur, r.price)} × {r.days} ÷ {r.cycleDays}
                  </small>
                </dd>
                {!!input.rate && (
                  <>
                    <dt>换算后</dt>
                    <dd>{money(shown, value)}</dd>
                  </>
                )}
                {premium != null && (
                  <>
                    <dt>溢价</dt>
                    <dd className={premium > 0 ? 'up' : 'down'}>
                      {premium > 0 ? '+' : ''}
                      {money(shown, premium)} <small>{pct(premiumPct)}</small>
                    </dd>
                  </>
                )}
              </>
            ) : (
              <>
                <dt>剩余价值</dt>
                <dd>--</dd>
                <dt>原因</dt>
                <dd>{why}</dd>
              </>
            )}
          </dl>
          <div className="pst-act">
            <button
              type="button"
              className="pst-btn primary"
              data-act="png"
              disabled={image === undefined}
              onClick={() => save(false)}
            >
              下载 PNG
            </button>
            <button
              type="button"
              className="pst-btn"
              data-act="copy"
              disabled={image === undefined}
              onClick={() => save(true)}
            >
              复制图片
            </button>
          </div>
          <p className="pst-msg" id="pstMsg" role="status">
            {message}
          </p>
        </form>
      </div>
    </dialog>
  )
}

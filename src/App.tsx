import { lazy, Suspense, useEffect, useState } from 'react'
import { limits, outage } from './contract/site'
import { nameOf } from './domain/signal'
import { useStation, useAppearance, useRoute } from './state/site'
import { useTargets } from './state/targets'
import { useVisit } from './state/visit'
import { Header, Footer, Ambient, Boot } from './ui/Frame'
import { Loading } from './ui/Common'
import { Overview } from './views/Overview'
import { Visitor } from './views/Visitor'
import '@fontsource-variable/sora/index.css'
import '@fontsource-variable/jetbrains-mono/index.css'
import '@fontsource-variable/noto-sans-sc/index.css'
import './styles/site.css'

const Duty = lazy(() => import('./views/Duty'))
const Detail = lazy(() => import('./views/Detail'))
const World = lazy(() => import('./views/World'))
const Billing = lazy(() => import('./views/Ledger'))
const Stability = lazy(() => import('./views/Stability'))
const Traffic = lazy(() => import('./views/Traffic'))
const Terminal = lazy(() => import('./views/Terminal'))
const Poster = lazy(() => import('./ui/Poster'))

export default function App() {
  const station = useStation(),
    route = useRoute()
  const { settings, nodes, link, loaded, updated, configured, now } = station
  const appearance = useAppearance(settings),
    { moving, dark, look, reduced } = appearance
  const [selected, poster] = useState<string | null>(null)
  useVisit((clear) => {
    if (clear) poster(null)
    station.reload(clear)
  })
  const targets = useTargets(nodes, settings)
  const node = nodes.find((n) => n.id === route.id),
    dialog = nodes.find((n) => n.id === selected)
  const page = route.page === 'duty' && settings.duty_room === 'off' ? 'dashboard' : route.page
  useEffect(() => {
    if (page !== route.page) history.replaceState(null, '', '#/')
  }, [page, route.page])
  useEffect(() => {
    poster(null)
  }, [route])
  useEffect(() => {
    document.title = (node ? nameOf(node) + ' · ' : '') + settings.site
  }, [node, settings.site])
  const terminal = <Terminal key={route.id} {...{ id: route.id, nodes, look, dark }} />
  function content() {
    if (page === 'dashboard')
      return (
        <Overview
          {...{
            nodes,
            settings,
            loaded,
            link,
            attention: route.attention,
            targets: targets.selected,
            rates: station.rates,
          }}
        />
      )
    if (!loaded || !configured)
      return (
        <>
          <div className="empty">{link === 'lost' || link === 'denied' ? outage[link] : <Loading large />}</div>
          {page === 'detail' && terminal}
        </>
      )
    switch (page) {
      case 'detail':
        return node ? (
          <Detail
            key={JSON.stringify([node.id, route.ping])}
            {...{
              n: node,
              nodes,
              settings,
              updated: updated!,
              ping: route.ping,
              moving,
              dark,
              look,
              poster,
              targets: targets.selected,
            }}
          />
        ) : (
          <section className="page on">
            <div className="empty">
              未找到节点 · <a href="#/">返回总览</a>
            </div>
            {terminal}
          </section>
        )
      case 'duty':
        return <Duty {...{ nodes, moving }} />
      case 'stability':
        return <Stability {...{ nodes, targets }} />
      case 'traffic':
        return <Traffic nodes={nodes} limits={limits(settings)} />
      case 'worldmap':
        return <World {...{ nodes, settings, targets: targets.selected }} />
      case 'billing':
        return <Billing {...{ nodes, now, poster }} />
    }
  }
  return (
    <>
      <Boot {...{ settings, nodes, loaded, reduced, configured }} />
      <Ambient />
      <Header {...{ settings, page, appearance, link, updated }}>
        <Visitor settings={settings} nodes={nodes} />
      </Header>
      <main>
        {loaded && (link === 'lost' || link === 'denied') && (
          <div role="status" className="history-error">
            {link === 'lost' ? '连接中断' : '登录已过期'} · 当前为上次快照
          </div>
        )}
        <Suspense fallback={<Loading large />}>{content()}</Suspense>
      </main>
      <Footer settings={settings} />
      {dialog && (
        <Suspense fallback={null}>
          <Poster n={dialog} settings={settings} close={() => poster(null)} />
        </Suspense>
      )}
    </>
  )
}

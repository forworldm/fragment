import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Server, Snapshot } from '../contract/bling'
import { defaults, limits, type Page, type Settings, type Link, type Look, type Mode } from '../contract/site'
import { settings } from '../io/http'
import { connect } from '../io/stream'
import { get, put } from '../platform/storage'
import { forget, observe } from '../theatre/events'
import { thresholds } from '../theatre/behavior'
import { useArchiveLife } from './history'
import { Rates } from './rates'

const empty: Server[] = []
export function useStation() {
  const [config, setConfig] = useState<Settings | null>(null)
  const [frame, setFrame] = useState<Snapshot>()
  const [link, setLink] = useState<Link>('opening')
  const [now, stamp] = useState(Date.now)
  const [trace] = useState(() => new Rates())
  const archive = useArchiveLife()
  const restart = useRef((_clear: boolean) => {})
  useEffect(() => {
    const stop = new AbortController()
    let current: Snapshot | undefined,
      configured = false
    void settings(stop.signal).then((value) => {
      if (stop.signal.aborted) return
      configured = true
      Object.assign(thresholds, limits(value))
      if (current) observe(current.servers)
      setConfig(value)
    })
    const accept = (snapshot: Snapshot, via: Link) => {
      current = snapshot
      const ids = new Set(snapshot.servers.map((n) => n.id))
      archive.limitTo(ids)
      archive.setPaused(false)
      trace.accept(snapshot.servers, Date.now())
      if (configured) observe(snapshot.servers)
      setFrame(snapshot)
      setLink(via)
      stamp(Date.now())
    }
    let close = connect(accept, setLink)
    // Another identity may see other data: start over, and drop what the old one fetched on request.
    restart.current = (clear) => {
      close()
      archive.setVisible(false)
      if (clear) {
        current = undefined
        // Wait for the new identity's node list before scheduling old consumers again.
        archive.setPaused(true)
        archive.clear()
        trace.accept([], Date.now())
        forget()
        setFrame(undefined)
      }
      // Requests sent before the identity changed must not write back with the old result.
      archive.setVisible(!document.hidden)
      setLink('opening')
      close = connect(accept, setLink)
    }
    return () => {
      stop.abort()
      close()
    }
  }, [])
  useEffect(() => {
    if (!frame || !config) return
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        if (link !== 'lost' && link !== 'denied') observe(frame.servers)
        stamp(Date.now())
      }
    }, 5000)
    return () => clearInterval(timer)
  }, [frame, config, link])
  return {
    nodes: frame?.servers ?? empty,
    updated: frame?.updated,
    link,
    now,
    loaded: !!frame,
    configured: !!config,
    settings: config ?? defaults,
    rates: trace.read,
    reload: (clear: boolean) => restart.current(clear),
  }
}

function route() {
  const [path, search] = location.hash.slice(1).split('?')
  const [, value, key] = path.split('/')
  const page: Page =
    value === 'map'
      ? 'worldmap'
      : ['duty', 'traffic', 'detail', 'stability', 'billing', 'worldmap'].includes(value)
        ? (value as Page)
        : 'dashboard'
  const params = new URLSearchParams(search)
  let id = ''
  if (page === 'detail' && key) {
    try {
      id = decodeURIComponent(key)
    } catch {
      /* Invalid path has no matching node. */
    }
  }
  return { page, id, attention: params.has('attention'), ping: params.get('tab') === 'ping' }
}
export function useRoute() {
  const [view, setView] = useState(route)
  useEffect(() => {
    const update = () => {
      setView(route())
      window.scrollTo({ top: 0, behavior: 'instant' })
    }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return view
}
function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query),
      change = () => setMatches(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [query])
  return matches
}
export function useChoice<T extends string>(key: string, fallback: T, valid?: T[]) {
  const [choices, choose] = useState(new Map<string, T>())
  const choice = choices.get(key) ?? (get(key) as T)
  const resolved = choice && (!valid || valid.includes(choice)) ? choice : fallback
  return [
    resolved,
    (value: T) => {
      put(key, value)
      choose((old) => new Map(old).set(key, value))
    },
  ] as const
}
export const colors = ['冰蓝', '玫瑰金', '纯白', '深海蓝', '酒红', '石墨银']
const looks = ['ice', 'rose', 'white']
const modes: Mode[] = ['auto', 'light', 'dark']
export function useAppearance(s: Settings) {
  const hud = s.ui_skin === 'hud'
  const autoDark = useMedia('(prefers-color-scheme: dark)')
  const reduced = useMedia('(prefers-reduced-motion: reduce)')
  const [mode, setMode] = useChoice<Mode>('mode', s.default_mode, modes)
  const [motion, setMotion] = useChoice('motion', s.background_motion)
  const initialDark = mode === 'dark' || (mode === 'auto' && autoDark)
  const fallback = Math.max(0, looks.indexOf(s.hud_palette)) + (initialDark ? 3 : 0)
  const [pal, pick] = useChoice('pal', String(fallback), ['0', '1', '2', '3', '4', '5'])
  const dark = hud ? +pal >= 3 : initialDark
  const moving = motion === 'on' && !reduced
  const cycle = () => (hud ? pick(String((+pal + 1) % 6)) : setMode(modes[(modes.indexOf(mode) + 1) % 3]))
  useLayoutEffect(() => {
    const d = document.documentElement.dataset
    Object.assign(d, {
      mode,
      theme: dark ? 'dark' : 'light',
      motion: moving ? 'on' : 'off',
      effects: s.visual_effects,
      viewSwitch: s.view_switch,
      duty: s.duty_room,
      homeScene: s.home_scene,
      hx: s.hero_style,
    })
    if (hud) {
      d.skin = dark ? 'hud' : 'hud-light'
      d.aesthetic = looks[+pal % 3]
    } else {
      delete d.skin
      delete d.aesthetic
    }
  }, [hud, dark, moving, mode, pal, s])
  const label = hud ? colors[+pal] : { auto: '自动', light: '浅色', dark: '深色' }[mode]
  const look: Look = hud ? (looks[+pal % 3] as Look) : 'classic'
  return {
    hud,
    look,
    moving,
    cycle,
    label,
    reduced,
    dark,
    mode,
    toggle: () => setMotion(moving ? 'off' : 'on'),
  }
}

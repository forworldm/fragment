import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Server } from '../contract/bling'
import type { Look } from '../contract/site'
import { nameOf } from '../domain/signal'
import { terminalPalette } from '../art/terminal'
import { useDesk } from '../state/terminal'
import { characterOf } from '../theatre/cast'
import { Shell } from '../ui/terminal/Shell'
import { showTerminal } from '../ui/terminal/reveal'

interface Props {
  id: string
  nodes: Server[]
  look: Look
  dark: boolean
}
/** Works without a snapshot: a node that left the list, or a signed-out page, must not take the screen away. */
export default function Terminal({ id, nodes, look, dark }: Props) {
  const desk = useDesk(),
    view = desk.view(id),
    frame = useRef<HTMLElement>(null),
    [wide, widen] = useState(false)
  const palette = terminalPalette(look, dark),
    filled = wide && view.visible && !view.folded && view.tabs.length > 0
  const title = (key: string) => {
    const n = nodes.find((x) => x.id === key)
    return n ? nameOf(n) : key
  }
  useLayoutEffect(() => desk.setTheme(terminalPalette(look, dark)), [desk, look, dark])
  useEffect(() => {
    if (wide && !filled) widen(false)
    if (!filled) return
    const { dataset } = document.documentElement
    dataset.tty = 'wide'
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !event.shiftKey) return
      event.preventDefault()
      event.stopPropagation()
      widen(false)
    }
    window.addEventListener('keydown', leave, true)
    return () => {
      delete dataset.tty
      window.removeEventListener('keydown', leave, true)
    }
  }, [wide, filled])
  useEffect(() => {
    if (view.summon && view.visible && !view.folded && desk.consumeReveal(id)) showTerminal()
  }, [desk, id, view.summon, view.visible, view.folded])
  useLayoutEffect(() => {
    if (view.activeId && !view.folded) desk.act(id, { type: 'fit', id: view.activeId })
  }, [desk, id, view.activeId, view.folded, view.fontSize, view.keys])
  if (!view.visible) return null
  return (
    <Shell
      {...{ frame, wide: filled, widen, name: title(id), host: characterOf(id), tint: palette.background }}
      tabs={view.tabs}
      activeId={view.activeId}
      hints={view.hints}
      others={[...new Set(view.others.map((tab) => tab.nodeId))].map((key) => ({ id: key, name: title(key) }))}
      elsewhere={view.others.length}
      folded={view.folded}
      limit={view.limit}
      fontSize={view.fontSize}
      keys={view.keys}
      zoom={desk.zoom}
      toggleKeys={desk.toggleKeys}
      surface={desk.workspace().surface}
      act={(action) => desk.act(id, action)}
    />
  )
}

import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { SshAction, SshTabView } from '../../contract/terminal'
import { sshStatus, sshTone, tabName } from '../../art/terminal'

interface Props {
  tabs: SshTabView[]
  activeId: string | null
  act: (action: SshAction) => void
}
export function Tabs({ tabs, activeId, act }: Props) {
  const list = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    returning = useRef('')
  const [editing, setEditing] = useState<{ id: string; original: string; draft: string } | null>(null)
  const editingId = editing?.id
  const focusTab = (id: string) => list.current?.querySelector<HTMLElement>(`[data-tab="${id}"]`)?.focus()

  useEffect(() => {
    if (editingId) {
      input.current?.focus()
      input.current?.select()
    } else if (returning.current) {
      focusTab(returning.current)
      returning.current = ''
    }
  }, [editingId])
  function finish(save: boolean) {
    if (!editing) return
    setEditing(null)
    if (save && editing.draft !== editing.original) act({ type: 'rename', id: editing.id, name: editing.draft })
  }
  function edit(tab: SshTabView) {
    if (editingId === tab.id) return
    finish(true)
    const original = tabName(tab)
    setEditing({ id: tab.id, original, draft: original })
  }
  function commit(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
    e.preventDefault()
    e.stopPropagation()
    returning.current = editingId!
    finish(e.key === 'Enter')
  }
  function move(e: KeyboardEvent, tab: SshTabView) {
    if (e.key === 'F2') {
      e.preventDefault()
      return edit(tab)
    }
    const at = tabs.indexOf(tab),
      to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = tabs[(to + tabs.length) % tabs.length]
    list.current!.dataset.nav = 'keyboard'
    act({ type: 'select', id: next.id })
    focusTab(next.id)
  }
  // Keep the editor open until the click target is known, so its neighbours do not move under the pointer.
  function hold(e: MouseEvent) {
    list.current!.dataset.nav = 'pointer'
    if (editing && e.button === 0 && (e.target as Element).closest('button')) e.preventDefault()
  }
  return (
    <div className="tty-tabs" ref={list} role="tablist" aria-label="终端标签页" onMouseDown={hold}>
      {tabs.map((tab) => {
        const on = tab.id === activeId
        return (
          <div
            key={tab.id}
            className={`tty-tab is-${sshTone(tab.phase)}${on ? ' on' : ''}`}
            role="presentation"
          >
            {editingId === tab.id ? (
              <input
                ref={input}
                aria-label="重命名终端标签，留空恢复默认名称"
                autoComplete="off"
                spellCheck={false}
                dir="auto"
                value={editing!.draft}
                onChange={(e) => setEditing({ ...editing!, draft: e.target.value })}
                onBlur={() => finish(true)}
                onKeyDown={commit}
              />
            ) : (
              <button
                type="button"
                role="tab"
                id={'tty-tab-' + tab.id}
                data-tab={tab.id}
                tabIndex={on ? 0 : -1}
                aria-selected={on}
                aria-controls={'tty-pane-' + tab.id}
                aria-keyshortcuts="F2"
                title={`${tabName(tab)} · ${sshStatus(tab)}${tab.unread ? ' · 有新输出' : ''}\n双击或按 F2 重命名，← → 切换标签`}
                aria-label={`${tabName(tab)}${tab.unread ? '，有新输出' : ''}`}
                onClick={() => {
                  finish(true)
                  act({ type: 'select', id: tab.id })
                }}
                onDoubleClick={() => edit(tab)}
                onKeyDown={(e) => move(e, tab)}
              >
                <i />
                <span dir="auto">{tabName(tab)}</span>
                {tab.unread && (
                  <b className="tty-unread" aria-hidden="true">
                    新
                  </b>
                )}
              </button>
            )}
            <button
              type="button"
              className="tty-x"
              title="关闭标签页。远端终端不会结束，可用 TOTP 恢复"
              aria-label={`关闭标签页：${tabName(tab)}`}
              onClick={() => {
                finish(true)
                act({ type: 'close', id: tab.id })
              }}
            >
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
}

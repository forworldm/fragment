import { type CSSProperties, type Ref } from 'react'
import {
  SSH_FONT_SIZES,
  type SshAction,
  type SshHint,
  type SshTabView,
  type TerminalSurface,
} from '../../contract/terminal'
import { detailLink } from '../../contract/site'
import { hintTime, tabName } from '../../art/terminal'
import type { Character } from '../../theatre/characters'
import { Pane } from './Pane'
import { Tabs } from './Tabs'

interface Props {
  frame: Ref<HTMLElement>
  name: string
  host: Character
  tabs: SshTabView[]
  activeId: string | null
  hints: SshHint[]
  others: { id: string; name: string }[]
  elsewhere: number
  folded: boolean
  limit: number
  wide: boolean
  tint: string
  fontSize: number
  keys: boolean
  zoom: (step: number) => void
  toggleKeys: () => void
  widen: (on: boolean) => void
  surface: (id: string) => TerminalSurface<HTMLElement> | null
  act: (action: SshAction) => void
}
export function Shell(p: Props) {
  const { tabs, hints, folded, act, name } = p
  const kept = [
    tabs.length && `${tabs.length} 个标签页保持中`,
    hints.length && `${hints.length} 个可恢复会话`,
  ].filter(Boolean)
  return (
    <section
      ref={p.frame}
      id="tty"
      className={'tty card' + (p.wide ? ' is-wide' : '')}
      aria-label="WebSSH 终端"
      style={{ '--tty': p.tint } as CSSProperties}
    >
      <header className="tty-h">
        <div>
          <b>WebSSH 终端</b>
          <span>
            {name}
            {folded && kept.length > 0 && ' · 已收起 · ' + kept.join(' · ')}
          </span>
        </div>
        <div className="tty-act">
          {!folded && (
            <div className="tty-tools tty-act" role="group" aria-label="终端显示设置">
              <button type="button" aria-pressed={p.keys} onClick={p.toggleKeys}>
                辅助按键
              </button>
              <button
                type="button"
                aria-label="缩小终端字号"
                disabled={p.fontSize === SSH_FONT_SIZES[0]}
                onClick={() => p.zoom(-1)}
              >
                A−
              </button>
              <output aria-label="终端字号">{p.fontSize}px</output>
              <button
                type="button"
                aria-label="放大终端字号"
                disabled={p.fontSize === SSH_FONT_SIZES.at(-1)}
                onClick={() => p.zoom(1)}
              >
                A+
              </button>
            </div>
          )}
          <button type="button" onClick={() => act({ type: 'new-tab' })}>
            + 新终端
          </button>
          {!folded && tabs.length > 0 && (
            <button
              type="button"
              aria-pressed={p.wide}
              title="Shift+Esc 还原窗口"
              aria-keyshortcuts="Shift+Escape"
              onClick={() => p.widen(!p.wide)}
            >
              {p.wide ? '还原' : '铺满窗口'}
            </button>
          )}
          {!p.wide && (
            <button
              type="button"
              aria-expanded={!folded}
              aria-controls="ttyBody"
              title="收起后连接保持"
              onClick={() => act({ type: 'collapse', value: !folded })}
            >
              {folded ? '展开终端' : '收起终端'}
            </button>
          )}
        </div>
      </header>
      <div id="ttyBody" hidden={folded}>
        {tabs.length > 0 && <Tabs {...{ tabs, act, activeId: p.activeId }} />}
        {p.limit > 0 && (
          <p className="tty-note warn" role="status">
            标签数量已满（{p.limit}），无法为 {name} 新建终端。请先关闭不用的标签。
          </p>
        )}
        {p.elsewhere > 0 && (
          <p className="tty-note">
            其他节点还有 {p.elsewhere} 个标签页保持中：
            {p.others.map((other) => (
              <a key={other.id} href={detailLink(other.id)}>
                {other.name}
              </a>
            ))}
          </p>
        )}
        {hints.length > 0 && (
          <div className="tty-note tty-hints">
            <span>可恢复会话：</span>
            {hints.map((hint) => (
              <span
                key={hint.sessionId}
                title={`${tabName(hint)}\n${hintTime(hint)}\n用新的节点 TOTP 接管该会话`}
              >
                <button type="button" onClick={() => act({ type: 'restore', sessionId: hint.sessionId })}>
                  <bdi>{tabName(hint)}</bdi> · #{hint.sessionId.slice(0, 8)} · TOTP 恢复
                </button>
                <button
                  type="button"
                  className="tty-x"
                  aria-label={`移除记录 ${tabName(hint)}`}
                  onClick={() => act({ type: 'dismiss', sessionId: hint.sessionId })}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {!tabs.length && (
          <p className="tty-note">还没有打开的终端。点「+ 新终端」，让{p.host.name}给你开门。</p>
        )}
        {tabs.map((tab) => {
          const surface = p.surface(tab.id)
          return (
            surface && (
              <Pane
                key={tab.id}
                {...{
                  tab,
                  surface,
                  act,
                  keys: p.keys,
                  host: p.host,
                  wide: p.wide,
                  active: tab.id === p.activeId && !folded,
                }}
              />
            )
          )
        })}
      </div>
    </section>
  )
}

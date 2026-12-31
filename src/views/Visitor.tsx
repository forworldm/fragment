import { detailLink, type Settings } from '../contract/site'
import type { Server } from '../contract/bling'
import { nameOf } from '../domain/signal'
import { access, useAccess } from '../state/access'
import { useDesk } from '../state/terminal'
import { AccessMenu } from '../ui/AccessMenu'

/** Top bar: who is looking, and which terminals are still open behind other pages. */
export function Visitor({ settings, nodes }: { settings: Settings; nodes: Server[] }) {
  const state = useAccess(),
    desk = useDesk(),
    { count, live, nodeId, unread } = desk.summary(),
    target = nodes.find((node) => node.id === nodeId),
    destination = target ? nameOf(target) : nodeId
  return (
    <>
      {count > 0 && (
        <button
          id="ttyBtn"
          className={'mode tty-chip' + (live ? ' is-live' : '')}
          aria-label={`${destination}，${count} 个终端标签页，${live} 个已连接，${unread} 个有新输出，点击前往`}
          title={`${destination} · ${count} 个终端标签页保持中，${live} 个已连接${unread ? `，${unread} 个有新输出` : ''}`}
          onClick={() => {
            desk.returnTo(nodeId)
            const target = detailLink(nodeId)
            if (location.hash.split('?')[0] !== target) location.hash = target
          }}
        >
          <i />
          <span><span className="tty-chip-label">终端 </span>{count}</span>
          {unread > 0 && <b className="tty-unread">{unread}</b>}
        </button>
      )}
      <AccessMenu
        {...{ state, settings }}
        login={access.login}
        logout={(everywhere) => void (everywhere ? access.logoutAll() : access.logout())}
        refresh={() => void access.refresh()}
        clear={access.clearError}
      />
    </>
  )
}

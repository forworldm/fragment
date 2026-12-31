import { detailLink, type Settings } from '../contract/site'
import { access, useAccess } from '../state/access'
import { useDesk } from '../state/terminal'
import { AccessMenu } from '../ui/AccessMenu'
import { showTerminal } from '../ui/terminal/reveal'

/** Top bar: who is looking, and which terminals are still open behind other pages. */
export function Visitor({ settings }: { settings: Settings }) {
  const state = useAccess(),
    desk = useDesk(),
    { count, live, nodeId } = desk.summary()
  return (
    <>
      {count > 0 && (
        <button
          id="ttyBtn"
          className={'mode tty-chip' + (live ? ' is-live' : '')}
          aria-label={`${count} 个终端标签页，${live} 个已连接，点击前往`}
          title={`${count} 个终端标签页保持中，${live} 个已连接`}
          onClick={() => {
            desk.act(nodeId, { type: 'collapse', value: false })
            const target = detailLink(nodeId)
            if (location.hash.split('?')[0] === target) showTerminal()
            else location.hash = target
          }}
        >
          <i />
          <span>终端 {count}</span>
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

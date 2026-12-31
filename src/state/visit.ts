import { useEffect } from 'react'
import { onRequestDenied } from '../io/http'
import { observePageLifecycle } from '../platform/lifecycle'
import { access, onAccess, watchAccess } from './access'
import { desk } from './terminal'

/** Edges are recorded before notifying other stores, so nested notifications cannot repeat checks. */
export function createVisitCoordinator(
  identity: Pick<typeof access, 'state' | 'refresh'>,
  terminals: Pick<
    ReturnType<typeof desk.workspace>,
    'tabs' | 'pauseRecovery' | 'resumeAfterLogin' | 'disconnectAll'
  >,
  reload: (clear: boolean) => void,
) {
  let kind = identity.state.kind,
    mutating = identity.state.busy,
    expired = false,
    retrying = false,
    disposed = false
  let refused = new Set<string>()
  async function verify() {
    if (disposed) return
    // Refusals cannot invalidate an identity already known to be absent or disabled.
    if (identity.state.kind === 'authenticated' || identity.state.kind === 'unknown') await identity.refresh()
    // A later retry edge must still pause when expiry was confirmed by an earlier check.
    if (!disposed && expired) terminals.pauseRecovery()
  }
  return {
    verify,
    identityChanged() {
      const previous = kind
      const wasMutating = mutating
      kind = identity.state.kind
      mutating = identity.state.busy
      if (previous === kind) return
      if (previous === 'authenticated' && kind === 'anonymous') {
        expired = true
        terminals.pauseRecovery()
      } else if (kind === 'authenticated' && expired) {
        expired = false
        if (!wasMutating) {
          terminals.resumeAfterLogin()
          reload(false)
        }
      }
    },
    confirmed(event: 'login' | 'logout') {
      expired = false
      if (event === 'login') terminals.resumeAfterLogin()
      else terminals.disconnectAll({ clearToken: true, reason: 'signed_out' })
      reload(event === 'logout')
    },
    terminalsChanged() {
      const tabs = terminals.tabs()
      const waiting = tabs.some((tab) => tab.phase === 'retry_wait')
      const failures = new Set(tabs.filter((tab) => tab.error === 'ws_failed').map((tab) => tab.id))
      const check = (waiting && !retrying) || [...failures].some((id) => !refused.has(id))
      retrying = waiting
      refused = failures
      if (check) void verify()
    },
    dispose() {
      disposed = true
    },
  }
}

/** The only place where identity, terminals and node data meet. None of them knows the others. */
export function useVisit(reload: (clear: boolean) => void) {
  useEffect(() => {
    const terminals = desk.workspace()
    const visit = createVisitCoordinator(access, terminals, reload)
    const cleanups = [
      // A passive expiry pauses recovery only. Screens, tokens and readings stay.
      watchAccess(visit.identityChanged),
      onAccess(visit.confirmed),
      desk.watch(visit.terminalsChanged),
      onRequestDenied(() => void visit.verify()),
      observePageLifecycle({
        onOnline: () => terminals.wake(),
        onVisible: () => access.refreshIfStale(),
        shouldWarnBeforeUnload: () => terminals.hasActive(),
        // Only the transport closes. The remote shell keeps running.
        onPageHide: () => {
          terminals.saveClosedHints()
          terminals.disconnectAll()
        },
      }),
    ]
    void access.refresh()
    return () => {
      visit.dispose()
      cleanups.forEach((stop) => stop())
    }
  }, [])
}

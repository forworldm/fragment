import { useEffect } from 'react'
import type { Link } from '../contract/site'
import { observePageLifecycle } from '../platform/lifecycle'
import { access, onAccess, watchAccess } from './access'
import { desk } from './terminal'

/** The only place where identity, terminals and node data meet. None of them knows the others. */
export function useVisit(link: Link, reload: (clear: boolean) => void) {
  useEffect(() => {
    const terminals = desk.workspace()
    let kind = access.state.kind,
      expired = false,
      retrying = false
    // A refused upgrade hides its HTTP status, so ask who we are before spending the retry budget.
    async function verify() {
      if (!desk.summary().retrying) return
      if (access.state.kind === 'authenticated') await access.refresh()
      if (expired) terminals.pauseRecovery()
    }
    const cleanups = [
      // A passive expiry pauses recovery only. Screens, tokens and readings stay.
      watchAccess(() => {
        const previous = kind
        kind = access.state.kind
        if (previous === kind) return
        if (previous === 'authenticated' && kind === 'anonymous') {
          expired = true
          void verify()
        } else if (kind === 'authenticated' && expired) {
          expired = false
          terminals.resumeAfterLogin()
        }
      }),
      onAccess((event) => {
        expired = false
        if (event === 'login') terminals.resumeAfterLogin()
        else terminals.disconnectAll({ clearToken: true, reason: 'signed_out' })
        reload(event === 'logout')
      }),
      desk.watch(() => {
        const before = retrying
        retrying = desk.summary().retrying
        if (retrying && !before) void verify()
      }),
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
    return () => cleanups.forEach((stop) => stop())
  }, [])
  // A 401 on the snapshot is the server's word on the identity: refresh the badge, never open a prompt.
  useEffect(() => {
    if (link === 'denied') void access.refresh()
  }, [link])
}

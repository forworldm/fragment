/** Coordinates the otherwise independent auth, SSH and data modules. */
import { onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { observeVisibility } from '@/platform/observers'
import { observePageLifecycle } from '@/platform/pageLifecycle'
import { SSH_TERMINAL_THEME_DARK, SSH_TERMINAL_THEME_LIGHT } from '@/config/terminalTheme'
import { useThemeStore } from '@/stores/theme'
import { useAuthStore } from '@/stores/auth'
import { useNodesStore } from '@/stores/nodes'
import { usePingSparkStore } from '@/stores/pingSpark'
import { useSshStore } from '@/stores/ssh'

/** `ready` flips once static config is loaded, so auth and SSH use the configured `apiBase`. */
export function useSessionWiring(ready: Ref<boolean>) {
  const auth = useAuthStore()
  const nodes = useNodesStore()
  const pingSparks = usePingSparkStore()
  const ssh = useSshStore()
  const theme = useThemeStore()
  watch(() => theme.dark, dark => ssh.setTheme(dark ? SSH_TERMINAL_THEME_DARK : SSH_TERMINAL_THEME_LIGHT), { immediate: true })
  const dataEpoch = ref(0)
  let sessionExpired = false
  let disposers: (() => void)[] = []

  function reload(clear: boolean): void {
    nodes.restart({ clear })
    pingSparks.reset()
    dataEpoch.value += 1
  }

  // A passive expiry only pauses recovery; it does not clear data or end live terminals.
  watch(() => auth.state.kind, (next, previous) => {
    if (next === 'authenticated') sessionExpired = false
    else if (previous === 'authenticated' && next === 'anonymous') sessionExpired = true
  }, { flush: 'sync' })

  // Failed upgrades hide their HTTP status. Check identity before spending the retry budget.
  watch([() => auth.state.kind, () => ssh.retrying], async ([kind, retrying], _previous, onCleanup) => {
    if (!retrying) return
    let current = true
    onCleanup(() => { current = false })
    if (kind === 'authenticated') await auth.refresh()
    if (current && sessionExpired) ssh.workspace().pauseRecovery()
  })

  // Only explicit sign-in / sign-out reloads node data.
  watch(() => auth.logins, () => {
    ssh.workspace().resumeAfterLogin()
    reload(false)
  })
  watch(() => auth.logouts, () => {
    ssh.workspace().disconnectAll({ clearToken: true, reason: 'signed_out' })
    reload(true)
  })

  watch(ready, () => {
    void auth.refresh()
    const workspace = ssh.workspace()
    disposers = [
      observeVisibility((hidden) => { if (!hidden) auth.refreshIfStale() }),
      observePageLifecycle({
        onOnline: () => workspace.wake(),
        shouldWarnBeforeUnload: () => workspace.hasActive(),
        // Only the transport closes; the remote terminal keeps running.
        onPageHide: () => {
          workspace.saveClosedHints()
          workspace.disconnectAll()
        },
      }),
    ]
  }, { once: true })

  onBeforeUnmount(() => disposers.forEach(dispose => dispose()))

  return { dataEpoch }
}

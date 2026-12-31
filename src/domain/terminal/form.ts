/** Pure state machine for a tab's verification form: errors are scoped to the submission that caused them. */
import type { PaneForm, SessionSnapshot } from '../../contract/terminal'

export const emptyPaneForm = (): PaneForm => ({ authMode: '', pending: false, error: '', lastPhase: '' })

const BUSY = new Set(['draining', 'connecting'])
const FAILED = new Set(['failed', 'disconnected'])

export function syncPaneForm(form: PaneForm, state: Pick<SessionSnapshot, 'phase' | 'error'>): PaneForm {
  const { phase, error } = state
  if (form.lastPhase === phase) {
    // Synchronous rejections (e.g. rate limit) keep the phase: release the submit lock only.
    return phase === 'auth' && form.pending ? { ...form, pending: false, error } : form
  }
  const next: PaneForm = { ...form, lastPhase: phase, error: phase === 'auth' ? error : '' }
  if (form.pending && BUSY.has(phase)) return next // keep the form on screen, disabled
  next.pending = false
  if (form.pending && FAILED.has(phase)) return { ...next, error }
  next.authMode = ''
  return next
}

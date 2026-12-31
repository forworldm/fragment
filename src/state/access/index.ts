import { useSyncExternalStore } from 'react'
import { createAuthApi } from '../../io/access'
import { createAuthSession } from './machine'

type Confirmed = 'login' | 'logout'
const watchers = new Set<() => void>()
const listeners = new Set<(event: Confirmed) => void>()
function join<T>(set: Set<T>, item: T) {
  set.add(item)
  return () => {
    set.delete(item)
  }
}

// One website identity per page. Node codes and resume tokens never pass through here.
export const access = createAuthSession({
  api: createAuthApi(),
  onChange: () => watchers.forEach((fn) => fn()),
  onEvent: (event) => listeners.forEach((fn) => fn(event)),
})
export const watchAccess = (fn: () => void) => join(watchers, fn)
/** Fires only for sign-ins and sign-outs that the server confirmed. */
export const onAccess = (fn: (event: Confirmed) => void) => join(listeners, fn)
export const useAccess = () => useSyncExternalStore(watchAccess, () => access.state)

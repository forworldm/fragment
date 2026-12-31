import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import { apiRootOf } from '../config/apiRoot.ts'
import { createAuthSession, initialAuthState } from '../controllers/authSession.ts'
import { createAuthApi } from '../services/authApi.ts'
import { useConfigStore } from './config.ts'

export const useAuthStore = defineStore('auth', () => {
  const config = useConfigStore()
  const state = shallowRef(initialAuthState())
  /** Counts server-confirmed sign-ins / sign-outs so the app can reload protected data. */
  const logins = ref(0)
  const logouts = ref(0)
  const session = createAuthSession({
    api: createAuthApi(undefined, () => apiRootOf(config.apiBase)),
    onChange: (next) => { state.value = next },
    onEvent: (event) => { (event === 'login' ? logins : logouts).value += 1 },
  })

  return {
    state,
    logins,
    logouts,
    refresh: session.refresh,
    refreshIfStale: session.refreshIfStale,
    login: session.login,
    logout: session.logout,
    logoutAll: session.logoutAll,
    clearError: session.clearError,
  }
})

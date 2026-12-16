import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import { HISTORY_PREFERENCES_KEY } from '../config/constants.ts'
import {
  isValidHistoryPreference,
  pickValidHistoryPreferences,
  resolveHistoryPreferences,
  type HistoryPreferenceOverrides,
  type HistoryPreferences,
} from '../config/historyPreferences.ts'
import { readStorage, removeStorage, writeStorage } from '../platform/storage.ts'
import { useConfigStore } from './config.ts'

/**
 * Browser-wide history choices. `app/bootstrap` calls `init()` once before any route renders,
 * so the first history request already uses the restored ranges.
 */
export const useHistoryPreferencesStore = defineStore('historyPreferences', () => {
  const configStore = useConfigStore()
  const overrides = shallowRef<HistoryPreferenceOverrides>({})
  let initialized = false

  const resolved = computed(() => resolveHistoryPreferences(overrides.value, configStore.config))
  const hasOverrides = computed(() => Object.keys(overrides.value).length > 0)

  function init(): void {
    if (initialized) return
    initialized = true
    const raw = readStorage(HISTORY_PREFERENCES_KEY)
    if (!raw) return
    try {
      const saved: unknown = JSON.parse(raw)
      if (saved && typeof saved === 'object' && !Array.isArray(saved)
        && 'version' in saved && saved.version === 1 && 'preferences' in saved) {
        overrides.value = pickValidHistoryPreferences(saved.preferences)
      }
    }
    catch { /* Invalid records leave the current defaults intact. */ }
  }

  /** Typed for callers; runtime validation stays because v-model emits are not type-checked. */
  function setPreference<K extends keyof HistoryPreferences>(key: K, value: HistoryPreferences[K]): void {
    if (!isValidHistoryPreference(key, value)) return
    init()
    if (resolved.value[key] === value) return
    overrides.value = { ...overrides.value, [key]: value }
    writeStorage(HISTORY_PREFERENCES_KEY, JSON.stringify({ version: 1, preferences: overrides.value }))
  }

  function preference<K extends keyof HistoryPreferences>(key: K) {
    return computed({
      get: () => resolved.value[key],
      set: (value: HistoryPreferences[K]) => { setPreference(key, value) },
    })
  }

  function reset(): void {
    initialized = true
    overrides.value = {}
    removeStorage(HISTORY_PREFERENCES_KEY)
  }

  return {
    section: preference('section'),
    trafficMode: preference('trafficMode'),
    dailyMode: preference('dailyMode'),
    connSplit: preference('connSplit'),
    probeView: preference('probeView'),
    showProbeBand: preference('showProbeBand'),
    resHours: preference('resHours'),
    trafficHours: preference('trafficHours'),
    dailyHours: preference('dailyHours'),
    availDays: preference('availDays'),
    hasOverrides,
    init,
    setPreference,
    reset,
  }
})

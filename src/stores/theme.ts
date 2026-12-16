import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { THEME_STORAGE_KEY } from '../config/constants.ts'
import { readStorage, writeStorage } from '../platform/storage.ts'
import { readSystemDark, watchSystemDark } from '../platform/themeDom.ts'
import { useConfigStore } from './config.ts'

/**
 * Visitor's explicit choice, else site `defaultTheme`, else OS preference.
 * Only `toggle()` persists to localStorage. No import-time browser side effects.
 */
export const useThemeStore = defineStore('theme', () => {
  const configStore = useConfigStore()
  const saved = ref<string | null>(null)
  const system = ref(false)
  let stopSystemWatch: (() => void) | null = null

  const dark = computed(() => {
    const def = configStore.config.defaultTheme
    const choice = saved.value ?? (def === 'system' ? null : def)
    return choice ? choice === 'dark' : system.value
  })

  function init(): void {
    saved.value = readStorage(THEME_STORAGE_KEY)
    system.value = readSystemDark()
    if (!stopSystemWatch) {
      stopSystemWatch = watchSystemDark((isDark) => { system.value = isDark })
    }
  }

  function dispose(): void {
    stopSystemWatch?.()
    stopSystemWatch = null
  }

  function toggle(): void {
    const next = dark.value ? 'light' : 'dark'
    writeStorage(THEME_STORAGE_KEY, next)
    saved.value = next
  }

  return { dark, init, dispose, toggle }
})

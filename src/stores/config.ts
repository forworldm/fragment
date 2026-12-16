import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'
import { LOCAL_CONFIG_KEY } from '../config/constants.ts'
import {
  configDefaults,
  diffLocalOverrides,
  pickValidConfig,
  type SiteConfig,
} from '../config/schema.ts'
import { readStorage, removeStorage, writeStorage } from '../platform/storage.ts'
import { fetchSiteConfig, readWindowConfig } from '../services/configApi.ts'
import { normalizeApiBase } from '../services/http.ts'

function readLocalOverrides(): Partial<SiteConfig> {
  const raw = readStorage(LOCAL_CONFIG_KEY)
  if (!raw) return {}
  try {
    return pickValidConfig(JSON.parse(raw), true)
  }
  catch {
    return {}
  }
}

export const useConfigStore = defineStore('config', () => {
  /** Operator-supplied static config (`./config.json` + `window.__BLING_PIXEL_CONFIG__`). */
  const baseConfig = shallowRef<SiteConfig>({ ...configDefaults })
  /** Visitor-level display preferences stored in localStorage. */
  const localOverrides = shallowRef<Partial<SiteConfig>>({})
  /** Effective merged configuration. */
  const config = shallowRef<SiteConfig>({ ...configDefaults })

  const hasLocalOverrides = computed(() => Object.keys(localOverrides.value).length > 0)
  const apiBase = computed(() => normalizeApiBase(config.value.apiBase))

  function syncMerged() {
    config.value = { ...baseConfig.value, ...localOverrides.value }
  }

  function saveLocalOverrides(next: Partial<SiteConfig>): void {
    const diff = diffLocalOverrides(baseConfig.value, next)
    localOverrides.value = diff
    if (Object.keys(diff).length) writeStorage(LOCAL_CONFIG_KEY, JSON.stringify(diff))
    else removeStorage(LOCAL_CONFIG_KEY)
    syncMerged()
  }

  function resetLocalOverrides(): void {
    saveLocalOverrides({})
  }

  async function load(fetchImpl?: typeof fetch): Promise<SiteConfig> {
    const fileCfg = await fetchSiteConfig(fetchImpl)
    const winCfg = readWindowConfig()
    baseConfig.value = { ...configDefaults, ...fileCfg, ...winCfg }
    localOverrides.value = readLocalOverrides()
    syncMerged()
    return config.value
  }

  return {
    baseConfig,
    localOverrides,
    config,
    hasLocalOverrides,
    apiBase,
    load,
    saveLocalOverrides,
    resetLocalOverrides,
  }
})

import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { DEFAULT_SITE_NAME } from '@/config/constants'
import { displayName } from '@/domain/node'
import { loadFonts } from '@/platform/fonts'
import { applyDarkClass, readFaviconHref, setDocumentTitle } from '@/platform/themeDom'
import { formatTransportMeta } from '@/presentation/labels'
import { useConfigStore } from '@/stores/config'
import { useHistoryPreferencesStore } from '@/stores/historyPreferences'
import { useNodesStore } from '@/stores/nodes'
import { useThemeStore } from '@/stores/theme'

/**
 * Top-level application lifecycle wiring:
 * theme + history preference restore -> static config load -> on-demand font sync
 * -> realtime stream -> document title.
 */
export function useAppBootstrap() {
  const route = useRoute()
  const configStore = useConfigStore()
  const nodesStore = useNodesStore()
  const themeStore = useThemeStore()
  const historyPreferences = useHistoryPreferencesStore()

  const ready = ref(false)
  const siteIconUrl = ref('./favicon.svg')

  themeStore.init()
  historyPreferences.init()
  watchEffect(() => applyDarkClass(themeStore.dark))

  watch(
    () => configStore.config.pixelFont,
    (enabled) => { if (ready.value) loadFonts(enabled) },
  )

  onMounted(async () => {
    siteIconUrl.value = readFaviconHref('./favicon.svg')
    const cfg = await configStore.load()
    loadFonts(cfg.pixelFont)
    ready.value = true
    nodesStore.start()
  })

  onBeforeUnmount(() => {
    nodesStore.stop()
    themeStore.dispose()
  })

  const siteName = computed(() => configStore.config.siteName.trim() || DEFAULT_SITE_NAME)
  const activeNodeName = computed(() => {
    if (route.name !== 'node') return undefined
    const id = String(route.params.id ?? '')
    const found = nodesStore.findNode(id)
    return found ? displayName(found) : id || undefined
  })

  watchEffect(() => {
    setDocumentTitle([activeNodeName.value, siteName.value].filter(Boolean).join(' · '))
  })

  const transport = computed(() => formatTransportMeta(
    nodesStore.transportState,
    nodesStore.activeWsEndpoint,
    configStore.config.pollIntervalMs,
  ))

  return { ready, siteIconUrl, siteName, transport }
}

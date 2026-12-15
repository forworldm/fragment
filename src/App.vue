<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { config, loadConfig } from '@/api/config'
import { activeWsEndpoint, nodes, startStream, stopStream, transportState } from '@/api/stream'
import PixelBackdrop from '@/components/PixelBackdrop.vue'
import PixelGuardian from '@/components/PixelGuardian.vue'
import PixelIcon from '@/components/PixelIcon.vue'
import ThemeSettingsModal from '@/components/ThemeSettingsModal.vue'
import { displayName } from '@/domain/node'
import { loadFonts } from '@/lib/fonts'
import { dark, toggleTheme } from '@/lib/theme'

const route = useRoute()
const ready = ref(false)
const showSettings = ref(false)
const siteIconUrl = ref('./favicon.svg')
const failedLogos = ref<string[]>([])

const logoUrl = computed(() => [config.value.logoUrl.trim(), siteIconUrl.value, './weathercock.png']
  .find(url => url && !failedLogos.value.includes(url)))

watch(() => config.value.logoUrl, () => { failedLogos.value = [] })

function logoError(event: Event) {
  const source = (event.target as HTMLImageElement).getAttribute('src')
  if (source) failedLogos.value = [...failedLogos.value, source]
}

onMounted(async () => {
  siteIconUrl.value = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.getAttribute('href') || './favicon.svg'
  const cfg = await loadConfig()
  loadFonts(cfg.pixelFont)
  ready.value = true
  startStream()
})

onBeforeUnmount(() => stopStream())

watchEffect(() => document.documentElement.classList.toggle('dark', dark.value))

const siteName = computed(() => config.value.siteName.trim() || 'Bling · Pixel')
const activeNodeName = computed(() => {
  if (route.name !== 'node') return undefined
  const id = String(route.params.id ?? '')
  const found = nodes.value?.find(n => n.id === id)
  return found ? displayName(found) : id || undefined
})
watchEffect(() => {
  document.title = [activeNodeName.value, siteName.value].filter(Boolean).join(' · ')
})

const transportMeta = computed(() => {
  switch (transportState.value) {
    case 'live':
      return { label: 'LIVE', cls: 'on', title: `WebSocket 实时推送中（${activeWsEndpoint.value}）` }
    case 'polling':
      return { label: 'POLL', cls: 'poll', title: `HTTP 轮询中（每 ${Math.round(config.value.pollIntervalMs / 1000)} 秒）` }
    case 'error':
      return { label: 'ERR', cls: '', title: '连接异常，正在自动重试' }
    default:
      return { label: 'SYNC', cls: 'wait', title: '正在连接 Bling 节点快照…' }
  }
})
</script>

<template>
  <div v-if="!ready" class="boot">
    <p class="display">LOADING<span class="caret">_</span></p>
  </div>

  <template v-else>
    <PixelBackdrop />
    <header class="top">
      <div class="wrap bar">
        <RouterLink to="/" class="brand">
          <img
            v-if="logoUrl"
            :key="logoUrl"
            :src="logoUrl"
            class="site-logo"
            width="32"
            height="32"
            alt=""
            @error="logoError"
          >
          <PixelGuardian v-else :size="32" aria-hidden="true" />
          <span>{{ siteName }}</span>
        </RouterLink>

        <span class="live" :title="transportMeta.title">
          <i class="dot" :class="transportMeta.cls" />
          <span class="display">{{ transportMeta.label }}</span>
        </span>

        <div class="grow" />

        <button class="btn" type="button" title="显示设置与 config.json 导入导出" @click="showSettings = true">
          <PixelIcon name="gear" :size="14" />
          <span class="btn-text">设置</span>
        </button>

        <button
          class="btn icon"
          type="button"
          :title="dark ? '切换到亮色' : '切换到暗色'"
          :aria-label="dark ? '切换到亮色' : '切换到暗色'"
          @click="toggleTheme"
        >
          <PixelIcon :name="dark ? 'sun' : 'moon'" :size="16" />
        </button>
      </div>
    </header>

    <ThemeSettingsModal v-if="showSettings" @close="showSettings = false" />

    <main class="wrap content">
      <RouterView />
    </main>
  </template>
</template>

<style scoped>
.boot {
  display: grid;
  place-items: center;
  min-height: 100svh;
}
.boot .display {
  margin: 0;
  font-size: 24px;
}
.caret { animation: caret 1s steps(1) infinite; }
@keyframes caret { 50% { opacity: 0; } }

.top {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg);
  border-bottom: var(--b) solid var(--ink);
}

.bar {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 56px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 22px;
  line-height: 1;
  text-decoration: none;
}

.site-logo {
  display: block;
  width: 32px;
  height: 32px;
  object-fit: contain;
  image-rendering: auto;
}

.brand > img,
.brand > svg { flex-shrink: 0; }

.brand span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.live {
  display: none;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

@media (min-width: 480px) {
  .live { display: flex; }
}

@media (max-width: 420px) {
  .btn-text { display: none; }
  .brand { font-size: 18px; }
}

.grow { flex: 1; }

.content {
  position: relative;
  z-index: 1;
  padding-bottom: calc(clamp(48px, 8svh, 80px) + env(safe-area-inset-bottom, 0px));
}
</style>

<style>
.wrap {
  width: 100%;
  max-width: 1400px;
  margin: 0 auto;
  padding: 0 16px;
}

@media (min-width: 640px) {
  .wrap { padding: 0 24px; }
}
</style>

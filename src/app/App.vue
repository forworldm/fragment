<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { ref } from 'vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import ThemeSettingsModal from '@/components/layout/ThemeSettingsModal.vue'
import PixelBackdrop from '@/components/world/PixelBackdrop.vue'
import { useConfigStore } from '@/stores/config'
import { useThemeStore } from '@/stores/theme'
import { useAppBootstrap } from './bootstrap'

const configStore = useConfigStore()
const themeStore = useThemeStore()
const { config, baseConfig, hasLocalOverrides } = storeToRefs(configStore)
const { dark } = storeToRefs(themeStore)
const { ready, siteIconUrl, siteName, transport } = useAppBootstrap()

const showSettings = ref(false)
</script>

<template>
  <div v-if="!ready" class="boot">
    <p class="display">LOADING<span class="caret">_</span></p>
  </div>

  <template v-else>
    <PixelBackdrop :animated="config.animatedBackground" />
    <AppHeader
      :site-name="siteName"
      :custom-logo-url="config.logoUrl"
      :site-icon-url="siteIconUrl"
      :transport="transport"
      :dark="dark"
      @open-settings="showSettings = true"
      @toggle-theme="themeStore.toggle()"
    />

    <ThemeSettingsModal
      v-if="showSettings"
      :config="config"
      :base-config="baseConfig"
      :has-local-overrides="hasLocalOverrides"
      @save="configStore.saveLocalOverrides($event)"
      @reset="configStore.resetLocalOverrides()"
      @close="showSettings = false"
    />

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

.content {
  position: relative;
  z-index: 1;
  padding-bottom: calc(clamp(48px, 8svh, 80px) + env(safe-area-inset-bottom, 0px));
}
</style>

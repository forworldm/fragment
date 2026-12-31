<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { ref } from 'vue'
import AuthMenu from '@/components/layout/AuthMenu.vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import ThemeSettingsModal from '@/components/layout/ThemeSettingsModal.vue'
import PixelBackdrop from '@/components/world/PixelBackdrop.vue'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import { useThemeStore } from '@/stores/theme'
import { useAppBootstrap } from './bootstrap'
import { useSessionWiring } from './session'

const configStore = useConfigStore()
const themeStore = useThemeStore()
const { config, baseConfig, hasLocalOverrides } = storeToRefs(configStore)
const { dark } = storeToRefs(themeStore)
const { ready, siteIconUrl, siteName, transport } = useAppBootstrap()

const showSettings = ref(false)
const authStore = useAuthStore()
const { state: authState } = storeToRefs(authStore)
const { dataEpoch } = useSessionWiring(ready)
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
    >
      <template #actions>
        <AuthMenu
          :state="authState"
          :login="authStore.login"
          @opened="authStore.refreshIfStale()"
          @closed="authStore.clearError()"
          @logout="authStore.logout()"
          @logout-all="authStore.logoutAll()"
          @recheck="authStore.refresh()"
        />
      </template>
    </AppHeader>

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
      <RouterView v-slot="{ Component, route }">
        <!-- A confirmed sign-in / sign-out remounts the view so protected data is fetched afresh. -->
        <component :is="Component" :key="`${String(route.name)}:${dataEpoch}`" />
      </RouterView>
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

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import PixelGuardian from '@/components/pixel/PixelGuardian.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import type { TransportBadgeMeta } from '@/presentation/labels'

const props = defineProps<{
  siteName: string
  customLogoUrl: string
  siteIconUrl: string
  transport: TransportBadgeMeta
  dark: boolean
}>()

const emit = defineEmits<{
  openSettings: []
  toggleTheme: []
}>()

const failedLogos = ref<string[]>([])
watch(() => props.customLogoUrl, () => { failedLogos.value = [] })

const logoUrl = computed(() => [props.customLogoUrl.trim(), props.siteIconUrl, './weathercock.png']
  .find(url => url && !failedLogos.value.includes(url)))

function logoError(event: Event) {
  const source = (event.target as HTMLImageElement).getAttribute('src')
  if (source) failedLogos.value = [...failedLogos.value, source]
}
</script>

<template>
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

      <span class="live" :title="transport.title">
        <i class="dot" :class="transport.cls" />
        <span class="display">{{ transport.label }}</span>
      </span>

      <div class="grow" />

      <slot name="actions" />

      <button class="btn" type="button" title="显示设置与 config.json 导入导出" @click="emit('openSettings')">
        <PixelIcon name="gear" :size="14" />
        <span class="btn-text">设置</span>
      </button>

      <button
        class="btn icon"
        type="button"
        :title="dark ? '切换到亮色' : '切换到暗色'"
        :aria-label="dark ? '切换到亮色' : '切换到暗色'"
        @click="emit('toggleTheme')"
      >
        <PixelIcon :name="dark ? 'sun' : 'moon'" :size="16" />
      </button>
    </div>
  </header>
</template>

<style scoped>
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
</style>

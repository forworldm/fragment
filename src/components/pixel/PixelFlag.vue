<script lang="ts">
import { createRasterCache } from '@/platform/rasterize'

// Emitted as separate files, never inlined: visitors fetch only the flags rendered.
const FLAGS = import.meta.glob<string>('/node_modules/flag-icons/flags/4x3/[a-z][a-z].svg', {
  query: '?no-inline',
  import: 'default',
  eager: true,
})

const urls = new Map(Object.entries(FLAGS).map(([path, url]) => [path.split('/').pop()!.slice(0, 2).toUpperCase(), url]))
const flagFor = createRasterCache(urls, { width: 24, height: 18, fit: 'stretch' })
</script>

<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { regionToCountryCode } from '@/utils/region'

const props = withDefaults(defineProps<{
  /** Raw Bling region string (ISO code, emoji, or English/Chinese name). */
  region: string
  /** Optional tooltip explaining whether this is configured or IP-probe reported. */
  title?: string
  /** Dashed border indicates IP-probe fallback rather than `metadata.region`. */
  inferred?: boolean
}>(), { inferred: false })

const iso = computed(() => regionToCountryCode(props.region))
const src = ref('')
const failed = ref(false)

watchEffect(() => {
  const code = iso.value
  src.value = ''
  failed.value = false
  if (!code) { failed.value = true; return }
  const p = flagFor(code)
  if (!p) { failed.value = true; return }
  p.then((s) => { if (iso.value === code) src.value = s })
    .catch(() => { if (iso.value === code) failed.value = true })
})

const label = computed(() => props.title || props.region)
const shortText = computed(() => props.region.length > 8 ? `${props.region.slice(0, 7)}…` : props.region)
</script>

<template>
  <span v-if="failed" class="badge region-text" :class="{ inferred }" :title="label">{{ shortText }}</span>
  <img v-else-if="src" class="flag" :class="{ inferred }" :src="src" :alt="region" :title="label" width="24" height="18">
  <span v-else class="flag" :class="{ inferred }" :title="label" aria-hidden="true" />
</template>

<style scoped>
.flag {
  display: block;
  flex: none;
  box-sizing: content-box;
  width: 24px;
  height: 18px;
  border: 2px solid var(--ink);
  background: var(--track);
  image-rendering: pixelated;
}

.flag.inferred,
.region-text.inferred {
  border-style: dashed;
}

.region-text {
  flex: none;
  max-width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>

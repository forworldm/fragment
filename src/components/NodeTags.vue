<script setup lang="ts">
import { computed } from 'vue'
import type { BlingNode } from '@/api/types'

const props = withDefaults(defineProps<{
  node: Pick<BlingNode, 'metadata'>
  showCustom?: boolean
}>(), { showCustom: true })

const COLORS = ['--green', '--blue', '--yellow', '--purple', '--red'] as const

const items = computed(() => {
  const out: { key: string, text: string, custom: boolean }[] = []
  const seen = new Set<string>()
  for (const raw of props.node.metadata?.tags ?? []) {
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push({ key: `t:${text}`, text, custom: false })
  }
  const custom = props.showCustom ? props.node.metadata?.custom?.trim() : ''
  if (custom) {
    out.push({ key: `c:${custom}`, text: custom, custom: true })
  }
  return out
})

function colorOf(tag: string): string {
  let h = 0
  for (const c of tag) h = (h * 31 + c.codePointAt(0)!) >>> 0
  return `var(${COLORS[h % COLORS.length]})`
}
</script>

<template>
  <ul v-if="items.length" class="tags">
    <li
      v-for="item in items"
      :key="item.key"
      :class="{ custom: item.custom }"
      :title="`${item.custom ? '自定义文本' : '标签'}：${item.text}`"
    >
      <i :style="{ background: item.custom ? 'var(--muted)' : colorOf(item.text) }" aria-hidden="true" />
      <span>{{ item.text }}</span>
    </li>
  </ul>
</template>

<style scoped>
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 0 6px 0 4px;
  border: 2px solid var(--ink);
  background: var(--bg);
  font-size: 12px;
  line-height: 16px;
}

li span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

li.custom {
  border-style: dashed;
  color: var(--muted);
}

i {
  flex: none;
  width: 6px;
  height: 6px;
}
</style>

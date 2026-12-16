<script setup lang="ts">
import { computed } from 'vue'
import { nodeTags } from '@/domain/node'
import { tagColor } from '@/presentation/tones'
import type { BlingNode } from '@/types/api'

const props = withDefaults(defineProps<{
  node: Pick<BlingNode, 'metadata'>
  showCustom?: boolean
}>(), { showCustom: true })

const items = computed(() => nodeTags(props.node, props.showCustom))
</script>

<template>
  <ul v-if="items.length" class="tags">
    <li
      v-for="item in items"
      :key="item.key"
      :class="{ custom: item.custom }"
      :title="`${item.custom ? '自定义文本' : '标签'}：${item.text}`"
    >
      <i :style="{ background: item.custom ? 'var(--muted)' : tagColor(item.text) }" aria-hidden="true" />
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

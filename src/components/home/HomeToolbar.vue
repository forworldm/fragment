<script setup lang="ts">
import GroupTabs from '@/components/common/GroupTabs.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import PixelSelect, { type PixelSelectOption } from '@/components/pixel/PixelSelect.vue'
import type { FilterAxis, StatusFilter } from '@/domain/overview'
import type { GroupTabItem } from '@/presentation/labels'

const AXIS_OPTIONS: readonly PixelSelectOption<FilterAxis>[] = [
  { value: 'tag', label: '按标签' },
  { value: 'region', label: '按地区' },
  { value: 'provider', label: '按服务商' },
]

const STATUS_OPTIONS: readonly PixelSelectOption<StatusFilter>[] = [
  { value: 'all', label: '全部状态' },
  { value: 'online', label: '仅在线' },
  { value: 'offline', label: '仅离线' },
]

defineProps<{
  tabs: GroupTabItem[]
  hideOffline: boolean
  view: 'grid' | 'list'
}>()

const emit = defineEmits<{
  'update:view': [mode: 'grid' | 'list']
}>()

const query = defineModel<string>('query', { required: true })
const axis = defineModel<FilterAxis>('axis', { required: true })
const selected = defineModel<string | null>('selected', { required: true })
const statusFilter = defineModel<StatusFilter>('statusFilter', { required: true })
</script>

<template>
  <div class="tools">
    <label class="search">
      <span class="display">&gt;</span>
      <input
        v-model="query"
        class="input"
        type="search"
        placeholder="搜索名称 / ID / 地区 / 服务商 / 标签"
        aria-label="搜索节点"
      >
    </label>

    <PixelSelect
      v-model="axis"
      :options="AXIS_OPTIONS"
      aria-label="分组维度"
      title="按节点元数据维度筛选"
    />

    <GroupTabs v-if="tabs.length" v-model="selected" class="tool-groups" :tabs="tabs" />
    <div v-else class="grow" />

    <PixelSelect
      v-if="!hideOffline"
      v-model="statusFilter"
      :options="STATUS_OPTIONS"
      aria-label="在线状态筛选"
      align="right"
    />

    <button class="btn icon" type="button" title="卡片视图" aria-label="卡片视图" :aria-pressed="view === 'grid'" @click="emit('update:view', 'grid')">
      <PixelIcon name="grid" :size="16" />
    </button>
    <button class="btn icon" type="button" title="列表视图" aria-label="列表视图" :aria-pressed="view === 'list'" @click="emit('update:view', 'list')">
      <PixelIcon name="list" :size="16" />
    </button>
  </div>
</template>

<style scoped>
.tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.search {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 1 280px;
  min-width: 160px;
}

.search .input {
  flex: 1;
  min-width: 0;
}

.tool-groups {
  flex: 1;
  min-width: 0;
}

.grow { flex: 1; }

@media (max-width: 900px) {
  .tools { flex-wrap: wrap; }
  .search { flex: 1 1 200px; max-width: none; }
  .tool-groups { order: 2; flex-basis: 100%; }
  .tools .grow { display: none; }
}
</style>

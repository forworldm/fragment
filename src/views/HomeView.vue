<script lang="ts">
import { ref } from 'vue'

export type FilterAxis = 'tag' | 'region' | 'provider'
export type StatusFilter = 'all' | 'online' | 'offline'

// Module-level so filters, search and layout survive navigating to a node page.
const axis = ref<FilterAxis>('tag')
const selected = ref<string | null>(null)
const statusFilter = ref<StatusFilter>('all')
const query = ref('')
const layout = ref<'grid' | 'list' | null>(null)
</script>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { config } from '@/api/config'
import { pingSparks, usePingSparks } from '@/api/pingSpark'
import { discoveryOnline, nodes, nodesError, refreshNow, snapshotUpdated } from '@/api/stream'
import type { BlingNode } from '@/api/types'
import GroupTabs from '@/components/GroupTabs.vue'
import NodeCard from '@/components/NodeCard.vue'
import NodeTable from '@/components/NodeTable.vue'
import Notice from '@/components/Notice.vue'
import PixelIcon from '@/components/PixelIcon.vue'
import Summary from '@/components/Summary.vue'
import { duplicateDisplayNames, matchesQuery, onlineState } from '@/domain/node'
import { pickProbes, probeList, type ProbeSummary } from '@/domain/probes'

const isOnline = (n: BlingNode) => onlineState(n, discoveryOnline.value.get(n.id)).online

const all = computed(() => (nodes.value ?? []).filter(n => isOnline(n) || !config.value.hideOffline))
const dupNames = computed(() => duplicateDisplayNames(nodes.value ?? []))

function valuesFor(n: BlingNode, mode: FilterAxis): string[] {
  if (mode === 'tag') {
    const tags = Array.isArray(n.metadata?.tags) ? n.metadata.tags.map(t => t.trim()).filter(Boolean) : []
    return [...new Set(tags)]
  }
  if (mode === 'region') {
    const r = n.metadata?.region?.trim()
    return r ? [r] : []
  }
  const p = n.metadata?.provider?.trim()
  return p ? [p] : []
}

const emptyLabel: Record<FilterAxis, string> = {
  tag: '无标签',
  region: '未设地区',
  provider: '未设服务商',
}

const axisLabel: Record<FilterAxis, string> = {
  tag: '标签',
  region: '地区',
  provider: '服务商',
}

const tabs = computed(() => {
  const counts = new Map<string, number>()
  let empty = 0
  for (const n of all.value) {
    const vals = valuesFor(n, axis.value)
    if (!vals.length) { empty++; continue }
    for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  if (!counts.size) return []
  return [
    { value: null, label: '全部', count: all.value.length },
    ...[...counts.entries()].map(([value, count]) => ({ value, label: value, count })),
    ...(empty > 0 ? [{ value: '', label: emptyLabel[axis.value], count: empty }] : []),
  ]
})

watch(axis, () => { selected.value = null })
watch(tabs, (list) => {
  if (!list.length) selected.value = null
  else if (!list.some(t => t.value === selected.value)) selected.value = null
})

const inScope = computed(() => {
  if (selected.value === null) return all.value
  return all.value.filter((n) => {
    const vals = valuesFor(n, axis.value)
    return selected.value === '' ? vals.length === 0 : vals.includes(selected.value!)
  })
})

const scopeKey = computed(() => selected.value === null ? '*' : `${axis.value}:${selected.value}`)
const scopeLabel = computed(() => {
  if (selected.value === null) return '全部节点'
  if (selected.value === '') return emptyLabel[axis.value]
  return `${axisLabel[axis.value]}：${selected.value}`
})

const shown = computed(() => {
  const list = inScope.value.filter((n) => {
    if (!matchesQuery(n, query.value)) return false
    if (statusFilter.value === 'all') return true
    return isOnline(n) === (statusFilter.value === 'online')
  })
  // Offline nodes sink while preserving Bling's server display order in each half.
  return [...list].sort((a, b) => Number(isOnline(b)) - Number(isOnline(a)))
})

const view = computed(() => layout.value ?? config.value.cardLayout)

usePingSparks()

const shownProbes = computed<Map<string, ProbeSummary[]> | undefined>(() => {
  if (!config.value.showPing) return undefined
  const { pingNames, pingProbes } = config.value
  const map = new Map<string, ProbeSummary[]>()
  for (const n of shown.value) {
    map.set(n.id, pickProbes(probeList(n), pingNames, pingProbes))
  }
  return map
})
</script>

<template>
  <div class="home">
    <Notice v-if="config.notice.trim()" :text="config.notice.trim()" />

    <div v-if="nodesError" class="box err-box" role="alert">
      <span>{{ nodesError }}</span>
      <button class="btn sm" type="button" @click="refreshNow">重试</button>
    </div>

    <template v-if="nodes">
      <Summary
        v-if="config.showSummary"
        :nodes="inScope"
        :discovery="discoveryOnline"
        :updated="snapshotUpdated"
        :scope-key="scopeKey"
        :scope-label="scopeLabel"
      />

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

        <select v-model="axis" class="select" aria-label="分组维度" title="按节点元数据维度筛选">
          <option value="tag">按标签</option>
          <option value="region">按地区</option>
          <option value="provider">按服务商</option>
        </select>

        <GroupTabs v-if="tabs.length" v-model="selected" class="tool-groups" :tabs="tabs" />
        <div v-else class="grow" />

        <select v-if="!config.hideOffline" v-model="statusFilter" class="select" aria-label="在线状态筛选">
          <option value="all">全部状态</option>
          <option value="online">仅在线</option>
          <option value="offline">仅离线</option>
        </select>

        <button class="btn icon" type="button" title="卡片视图" aria-label="卡片视图" :aria-pressed="view === 'grid'" @click="layout = 'grid'">
          <PixelIcon name="grid" :size="16" />
        </button>
        <button class="btn icon" type="button" title="列表视图" aria-label="列表视图" :aria-pressed="view === 'list'" @click="layout = 'list'">
          <PixelIcon name="list" :size="16" />
        </button>
      </div>

      <p v-if="!all.length" class="empty display">NO NODES YET</p>
      <p v-else-if="!shown.length" class="empty">没有匹配的节点</p>
      <div v-else-if="view === 'grid'" class="grid">
        <NodeCard
          v-for="n in shown"
          :key="n.id"
          :node="n"
          :discovery-online="discoveryOnline.get(n.id)"
          :updated="snapshotUpdated"
          :show-price="config.showPrice"
          :reminder-days="config.expiryReminderDays"
          :duplicate-name="dupNames.has(n.metadata?.name?.trim() || n.id)"
          :probes="shownProbes?.get(n.id)"
          :sparks="pingSparks"
          :show-sparkline="config.showPingSparkline"
        />
      </div>
      <NodeTable
        v-else
        :nodes="shown"
        :discovery="discoveryOnline"
        :updated="snapshotUpdated"
        :duplicate-names="dupNames"
        :probes="shownProbes"
      />
    </template>

    <div v-else class="grid">
      <div v-for="i in 4" :key="i" class="box skeleton ghost" />
    </div>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding-top: 20px;
}

.err-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  color: var(--red);
  border-color: var(--red);
}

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

.grid {
  display: grid;
  gap: 20px;
  grid-template-columns: minmax(0, 1fr);
  align-items: stretch;
}

@media (min-width: 720px) {
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (min-width: 1080px) {
  .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (min-width: 1360px) {
  .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

.ghost { height: 240px; }

.empty {
  margin: 48px 0;
  text-align: center;
  color: var(--muted);
  font-size: 16px;
}
</style>

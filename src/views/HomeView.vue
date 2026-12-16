<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import Notice from '@/components/common/Notice.vue'
import HomeToolbar from '@/components/home/HomeToolbar.vue'
import NodeCard from '@/components/home/NodeCard.vue'
import NodeTable from '@/components/home/NodeTable.vue'
import SummaryPanel from '@/components/home/SummaryPanel.vue'
import { usePingSparks } from '@/composables/usePingSparks'
import { displayName, duplicateDisplayNames, onlineState } from '@/domain/node'
import {
  buildGroupBuckets,
  buildScopeKey,
  filterAndOrderNodes,
  filterByScope,
} from '@/domain/overview'
import { pickProbes, probeList, type ProbeSummary } from '@/domain/probes'
import { formatGroupTabs, formatScopeLabel } from '@/presentation/labels'
import { useConfigStore } from '@/stores/config'
import { useHomeFilterStore } from '@/stores/homeFilter'
import { useNodesStore } from '@/stores/nodes'

const router = useRouter()
const configStore = useConfigStore()
const nodesStore = useNodesStore()
const filterStore = useHomeFilterStore()

const { config } = storeToRefs(configStore)
const { nodes, discoveryOnline, nodesError, snapshotUpdated, speedHistory } = storeToRefs(nodesStore)
const { axis, selected, statusFilter, query, layout } = storeToRefs(filterStore)
const { sparks } = usePingSparks()

const all = computed(() =>
  (nodes.value ?? []).filter(n => onlineState(n, discoveryOnline.value.get(n.id)).online || !config.value.hideOffline))
const dupNames = computed(() => duplicateDisplayNames(nodes.value ?? []))

const tabs = computed(() => formatGroupTabs(buildGroupBuckets(all.value, axis.value), axis.value))

watch(axis, () => { selected.value = null })
watch(tabs, (list) => {
  if (!list.length || !list.some(t => t.value === selected.value)) selected.value = null
})

const inScope = computed(() => filterByScope(all.value, axis.value, selected.value))
const scopeKey = computed(() => buildScopeKey(axis.value, selected.value))
const scopeLabel = computed(() => formatScopeLabel(axis.value, selected.value))
const scopeSpeed = computed(() => speedHistory.value.get(scopeKey.value) ?? [])
const shown = computed(() => filterAndOrderNodes(inScope.value, discoveryOnline.value, query.value, statusFilter.value))
const view = computed(() => layout.value ?? config.value.cardLayout)

const shownProbes = computed<Map<string, ProbeSummary[]> | undefined>(() => {
  if (!config.value.showPing) return undefined
  const { pingNames, pingProbes } = config.value
  const map = new Map<string, ProbeSummary[]>()
  for (const n of shown.value) {
    map.set(n.id, pickProbes(probeList(n), pingNames, pingProbes))
  }
  return map
})

function openNode(id: string) {
  void router.push({ name: 'node', params: { id } })
}
</script>

<template>
  <div class="home">
    <Notice v-if="config.notice.trim()" :text="config.notice.trim()" />

    <div v-if="nodesError" class="box err-box" role="alert">
      <span>{{ nodesError }}</span>
      <button class="btn sm" type="button" @click="nodesStore.refreshNow()">重试</button>
    </div>

    <template v-if="nodes">
      <SummaryPanel
        v-if="config.showSummary"
        :nodes="inScope"
        :discovery="discoveryOnline"
        :updated="snapshotUpdated"
        :scope-key="scopeKey"
        :scope-label="scopeLabel"
        :speed-samples="scopeSpeed"
        :reminder-days="config.expiryReminderDays"
      />

      <HomeToolbar
        v-model:query="query"
        v-model:axis="axis"
        v-model:selected="selected"
        v-model:status-filter="statusFilter"
        :tabs="tabs"
        :hide-offline="config.hideOffline"
        :view="view"
        @update:view="layout = $event"
      />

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
          :duplicate-name="dupNames.has(displayName(n))"
          :probes="shownProbes?.get(n.id)"
          :sparks="sparks"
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
        @select="openNode"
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

<script setup lang="ts">
import '@/styles/detail.css'
import { storeToRefs } from 'pinia'
import { computed, ref, toRef, useTemplateRef, watch } from 'vue'
import NodeHero from '@/components/detail/NodeHero.vue'
import NodeSocketsPanel from '@/components/detail/NodeSocketsPanel.vue'
import NodeTrafficBreakdown from '@/components/detail/NodeTrafficBreakdown.vue'
import AvailabilitySection from '@/components/history/AvailabilitySection.vue'
import HistorySectionTabs from '@/components/history/HistorySectionTabs.vue'
import ProbeHistorySection from '@/components/history/ProbeHistorySection.vue'
import ResourceHistorySection from '@/components/history/ResourceHistorySection.vue'
import TrafficHistorySection from '@/components/history/TrafficHistorySection.vue'
import PixelIcon from '@/components/pixel/PixelIcon.vue'
import { useNodeHistory } from '@/composables/useNodeHistory'
import { useSingleNode } from '@/composables/useSingleNode'
import { HOUR_MS } from '@/config/constants'
import { resolutionForSpan, RESOURCE_RANGES } from '@/config/history'
import type { HistorySectionTab } from '@/config/historyPreferences'
import { normalizeProbeLimit, probeTargets } from '@/domain/probes'
import { loadList } from '@/domain/resources'
import { resolveLinkedHistoryAxis } from '@/presentation/historyCharts'
import { resolutionStepLabel } from '@/presentation/labels'
import { useConfigStore } from '@/stores/config'
import { useHistoryPreferencesStore } from '@/stores/historyPreferences'
import { useNodesStore } from '@/stores/nodes'
import SshDock from './SshDock.vue'

const props = defineProps<{ id: string }>()
const nodeId = toRef(props, 'id')

const { config } = storeToRefs(useConfigStore())
const { discoveryOnline, hasFullSnapshot, snapshotUpdated } = storeToRefs(useNodesStore())
const { node, loading: singleLoading, error: singleError } = useSingleNode(nodeId)

const probePreviewLimit = computed(() => normalizeProbeLimit(config.value.pingProbes))
const loadPeriods = computed(() => node.value ? loadList(node.value).map(l => l.periodMs) : [])
const allTargets = computed(() => node.value ? probeTargets(node.value) : [])

// Restored once by app/bootstrap before any route renders.
const historyPreferences = useHistoryPreferencesStore()
const {
  section,
  trafficMode,
  dailyMode,
  connSplit,
  probeView,
  showProbeBand,
  resHours,
  trafficHours,
  dailyHours,
  availDays,
  hasOverrides: hasHistoryOverrides,
} = storeToRefs(historyPreferences)

const {
  syncTime,
  availability,
  traffic,
  dailyTraffic,
  resources,
  probes,
  reloadAll,
} = useNodeHistory({
  nodeId,
  loadPeriods,
  allTargets,
  probePreviewLimit,
  ranges: { resHours, trafficHours, dailyHours, availDays },
})

const { data: availData, skeleton: availSkeleton, status: availStatus, error: availError } = availability
const { data: trafficData, skeleton: trafficSkeleton, status: trafficStatus, error: trafficError } = traffic
const { data: dailyData, skeleton: dailySkeleton, status: dailyStatus, error: dailyError } = dailyTraffic
const { resData, resSkeleton, resStatus, resError, loadData, loadSkeleton, loadStatus, loadError } = resources
const {
  expanded: expandProbeHistory,
  hidden: hiddenProbes,
  results: probeResults,
  requests: probeRequests,
  activeTargets,
  showLoading: probesLoading,
} = probes

const showSection = (name: Exclude<HistorySectionTab, 'all'>) => section.value === 'all' || section.value === name
const expandLiveProbes = ref(false)
const sshDock = useTemplateRef<InstanceType<typeof SshDock>>('sshDock')

watch(nodeId, () => { expandLiveProbes.value = false })

const resStep = computed(() => resolutionForSpan(resHours.value * HOUR_MS))
const resStepLabel = computed(() => resolutionStepLabel(resStep.value))

// Keep every chart sharing `syncTime` (resources, load, probes) on the newest available data axis.
const sharedAxis = computed(() => resolveLinkedHistoryAxis({
  resources: resData.value,
  loads: loadData.value,
  probeTargets: activeTargets.value,
  probes: probeResults.value,
}, resStep.value))
</script>

<template>
  <div class="detail">
    <div class="top-actions">
      <RouterLink to="/" class="btn"><PixelIcon name="back" :size="14" />返回</RouterLink>
      <span class="grow" />
      <button v-if="node" class="btn ssh-open" type="button" title="打开此节点的 WebSSH 终端（需要节点 TOTP 验证码）" @click="sshDock?.openTerminal()">
        <PixelIcon name="terminal" :size="14" />SSH 终端
      </button>
      <button v-if="node" class="btn" type="button" @click="reloadAll">
        <PixelIcon name="refresh" :size="14" />刷新历史
      </button>
    </div>

    <p v-if="!node && (singleLoading || !hasFullSnapshot) && !singleError" class="box skeleton ghost" />
    <div v-else-if="!node" class="empty box">
      <span class="display">404</span>
      <span>{{ singleError || '节点不存在或已注销' }}</span>
      <span class="muted num">ID: {{ id }}</span>
    </div>

    <NodeHero
      v-else
      :node="node"
      :discovery-online="discoveryOnline.get(node.id)"
      :updated="snapshotUpdated"
      :show-price="config.showPrice"
    />

    <!-- Outside the node guard: snapshot updates never remount or drop a live terminal. -->
    <SshDock ref="sshDock" :node-id="id" />

    <template v-if="node">

      <div class="sub-grid">
        <NodeTrafficBreakdown :node="node" />
        <NodeSocketsPanel
          v-model:probes-expanded="expandLiveProbes"
          :node="node"
          :probe-preview-limit="probePreviewLimit"
        />
      </div>

      <div class="history-controls">
        <HistorySectionTabs v-model="section" />
        <button class="btn" type="button" :disabled="!hasHistoryOverrides" @click="historyPreferences.reset()">
          恢复历史默认
        </button>
      </div>

      <AvailabilitySection
        v-if="showSection('availability')"
        v-model:days="availDays"
        :data="availData"
        :skeleton="availSkeleton"
        :status="availStatus"
        :error="availError"
      />

      <TrafficHistorySection
        v-if="showSection('traffic')"
        v-model:traffic-hours="trafficHours"
        v-model:daily-hours="dailyHours"
        v-model:traffic-mode="trafficMode"
        v-model:daily-mode="dailyMode"
        :traffic-data="trafficData"
        :traffic-skeleton="trafficSkeleton"
        :traffic-status="trafficStatus"
        :traffic-error="trafficError"
        :daily-data="dailyData"
        :daily-skeleton="dailySkeleton"
        :daily-status="dailyStatus"
        :daily-error="dailyError"
        :timezone-offset-ms="node.metadata?.timezone_offset_ms"
      />

      <!-- Shared range bar for Resources / Load / Probes (max 24H@60s, 60D@3600s) -->
      <div v-if="showSection('resources') || showSection('probes')" class="ranges">
        <button
          v-for="r in RESOURCE_RANGES"
          :key="r.hours"
          class="btn display"
          type="button"
          :aria-pressed="resHours === r.hours"
          @click="resHours = r.hours"
        >{{ r.label }}</button>
        <span class="muted">{{ resStepLabel }} · 最长 60 天 · 悬停联动游标</span>
        <span v-if="resSkeleton || loadSkeleton || probesLoading" class="muted display">LOADING…</span>
      </div>

      <ResourceHistorySection
        v-if="showSection('resources')"
        v-model:sync-time="syncTime"
        v-model:conn-split="connSplit"
        :hours="resHours"
        :shared-axis="sharedAxis"
        :res-data="resData"
        :res-skeleton="resSkeleton"
        :res-status="resStatus"
        :res-error="resError"
        :has-load-windows="loadPeriods.length > 0"
        :load-data="loadData"
        :load-skeleton="loadSkeleton"
        :load-status="loadStatus"
        :load-error="loadError"
      />

      <ProbeHistorySection
        v-if="showSection('probes')"
        v-model:sync-time="syncTime"
        v-model:view="probeView"
        v-model:show-band="showProbeBand"
        v-model:expanded="expandProbeHistory"
        :hours="resHours"
        :shared-axis="sharedAxis"
        :total-targets="allTargets.length"
        :preview-limit="probePreviewLimit"
        :active-targets="activeTargets"
        :results="probeResults"
        :requests="probeRequests"
        :hidden="hiddenProbes"
        @toggle="probes.toggleTarget"
        @solo="probes.soloTarget"
        @show-all="probes.showAllTargets"
      />
    </template>
  </div>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding-top: 20px;
}

.top-actions,
.history-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.history-controls { flex-wrap: wrap; }
.history-controls .btn:disabled { opacity: 0.5; cursor: not-allowed; }

.grow { flex: 1; }
.ghost { height: 280px; margin: 0; }

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 64px 20px;
  color: var(--muted);
}
.empty .display { font-size: 48px; color: var(--ink); }

.ranges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
</style>

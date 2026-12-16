import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { DAY_MS, HISTORY_REFRESH_MS, HOUR_MS } from '../config/constants.ts'
import { makeRange, MAX_SPAN_MS } from '../config/history.ts'
import { isDocumentHidden, observeVisibility } from '../platform/observers.ts'
import { createHistoryClient } from '../services/historyApi.ts'
import { useConfigStore } from '../stores/config.ts'
import type {
  AvailabilityData,
  DailyTrafficData,
  HistoryEnvelope,
  TrafficHistoryData,
} from '../types/api.ts'
import { useAbortableTask } from './useAbortableTask.ts'
import { useProbeHistory } from './useProbeHistory.ts'
import { useResourceHistory } from './useResourceHistory.ts'

export interface HistoryRangeRefs {
  resHours: Ref<number>
  trafficHours: Ref<number>
  dailyHours: Ref<number>
  availDays: Ref<number>
}

export interface UseNodeHistoryOptions {
  nodeId: Ref<string>
  loadPeriods: Ref<number[]>
  allTargets: Ref<string[]>
  probePreviewLimit: Ref<number>
  ranges: HistoryRangeRefs
}

/**
 * Coordinates all 6 Bling history endpoints for the node detail page:
 * loading for the caller-owned range refs, linked crosshair timestamp, 60s refresh timer,
 * `visibilitychange` abort/reload, and cleanup on route switch / unmount.
 */
export function useNodeHistory({ nodeId, loadPeriods, allTargets, probePreviewLimit, ranges }: UseNodeHistoryOptions) {
  const configStore = useConfigStore()
  const client = createHistoryClient(() => configStore.apiBase)

  const { resHours, trafficHours, dailyHours, availDays } = ranges
  const syncTime = ref<number | null>(null)

  const availability = useAbortableTask<HistoryEnvelope<AvailabilityData>>('可用率加载失败')
  const traffic = useAbortableTask<HistoryEnvelope<TrafficHistoryData>>('流量历史加载失败')
  const dailyTraffic = useAbortableTask<HistoryEnvelope<DailyTrafficData>>('每日流量加载失败')
  const resources = useResourceHistory(client, nodeId, resHours, loadPeriods)
  const probes = useProbeHistory(client, nodeId, resHours, allTargets, probePreviewLimit)

  const loadAvailability = () => availability.run((signal) => {
    const range = makeRange(availDays.value * DAY_MS, MAX_SPAN_MS.availability)
    return client.availability(nodeId.value, range.from_ms, range.to_ms, signal)
  })

  const loadTraffic = () => traffic.run((signal) => {
    const range = makeRange(trafficHours.value * HOUR_MS, MAX_SPAN_MS.traffic)
    return client.traffic(nodeId.value, range.from_ms, range.to_ms, signal)
  })

  const loadDailyTraffic = () => dailyTraffic.run((signal) => {
    const range = makeRange(dailyHours.value * HOUR_MS, MAX_SPAN_MS.trafficDays)
    return client.dailyTraffic(nodeId.value, range.from_ms, range.to_ms, signal)
  })

  function reloadAll(): void {
    void loadAvailability()
    void loadTraffic()
    void loadDailyTraffic()
    void resources.load()
    void probes.load()
  }

  function abortAll(): void {
    availability.abort()
    traffic.abort()
    dailyTraffic.abort()
    resources.abort()
    probes.abort()
  }

  const loadPeriodsKey = computed(() => loadPeriods.value.join(','))

  watch(nodeId, () => {
    probes.reset()
    syncTime.value = null
    reloadAll()
  }, { immediate: true })

  watch(availDays, () => { void loadAvailability() })
  watch(trafficHours, () => { void loadTraffic() })
  watch(dailyHours, () => { void loadDailyTraffic() })
  watch([resHours, loadPeriodsKey], () => { void resources.load() })
  watch([resHours, probes.targetsKey], () => { void probes.load() })

  const timer = setInterval(() => {
    if (!isDocumentHidden()) reloadAll()
  }, HISTORY_REFRESH_MS)

  const stopVisibility = observeVisibility((hidden) => {
    if (hidden) abortAll()
    else reloadAll()
  })

  onBeforeUnmount(() => {
    clearInterval(timer)
    abortAll()
    stopVisibility()
  })

  return {
    syncTime,
    availability,
    traffic,
    dailyTraffic,
    resources,
    probes,
    reloadAll,
  }
}

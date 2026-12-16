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
import type { HistoryLoadOptions } from '../types/history.ts'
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
 * initial/user-triggered loads (skeleton), silent 60s refresh timer and `visibilitychange` resume
 * (pixel status squares, keeping existing data on screen), linked crosshair timestamp, and cleanup.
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

  const loadAvailability = (options?: HistoryLoadOptions) => availability.run((signal) => {
    const range = makeRange(availDays.value * DAY_MS, MAX_SPAN_MS.availability, options?.nowMs)
    return client.availability(nodeId.value, range.from_ms, range.to_ms, signal)
  }, `${nodeId.value}|${availDays.value}`, options)

  const loadTraffic = (options?: HistoryLoadOptions) => traffic.run((signal) => {
    const range = makeRange(trafficHours.value * HOUR_MS, MAX_SPAN_MS.traffic, options?.nowMs)
    return client.traffic(nodeId.value, range.from_ms, range.to_ms, signal)
  }, `${nodeId.value}|${trafficHours.value}`, options)

  const loadDailyTraffic = (options?: HistoryLoadOptions) => dailyTraffic.run((signal) => {
    const range = makeRange(dailyHours.value * HOUR_MS, MAX_SPAN_MS.trafficDays, options?.nowMs)
    return client.dailyTraffic(nodeId.value, range.from_ms, range.to_ms, signal)
  }, `${nodeId.value}|${dailyHours.value}`, options)

  const loadPeriodsKey = computed(() => loadPeriods.value.join(','))

  function runAll(silent: boolean): void {
    const nowMs = Date.now()
    if (!silent) syncTime.value = null
    const options: HistoryLoadOptions = { silent, nowMs }
    void loadAvailability(options)
    void loadTraffic(options)
    void loadDailyTraffic(options)
    void resources.load(options)
    void probes.load(options)
  }

  /** Explicit user-triggered or initial reload (always non-silent, safe to bind directly to `@click`). */
  function reloadAll(): void {
    runAll(false)
  }

  function abortAll(): void {
    availability.abort()
    traffic.abort()
    dailyTraffic.abort()
    resources.abort()
    probes.abort()
  }

  watch(nodeId, () => {
    probes.reset()
    reloadAll()
  }, { immediate: true })

  watch(availDays, () => { void loadAvailability() })
  watch(trafficHours, () => { void loadTraffic() })
  watch(dailyHours, () => { void loadDailyTraffic() })
  watch(
    [nodeId, resHours, loadPeriodsKey, probes.targetsKey],
    ([id, hours, periods, targets], [previousId, previousHours, previousPeriods, previousTargets]) => {
      // The node watcher has already requested all endpoints with the current ranges and lists.
      if (id !== previousId) return
      const rangeChanged = hours !== previousHours
      const nowMs = Date.now()
      if (rangeChanged) syncTime.value = null
      if (rangeChanged || periods !== previousPeriods) void resources.load({ silent: !rangeChanged, nowMs })
      if (rangeChanged || targets !== previousTargets) void probes.load({ silent: !rangeChanged, nowMs })
    },
  )

  const timer = setInterval(() => {
    if (!isDocumentHidden()) runAll(true)
  }, HISTORY_REFRESH_MS)

  const stopVisibility = observeVisibility((hidden) => {
    if (hidden) abortAll()
    else runAll(true)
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

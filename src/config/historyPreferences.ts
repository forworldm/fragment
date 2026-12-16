import { AVAILABILITY_RANGES, DAILY_TRAFFIC_RANGES, RESOURCE_RANGES, TRAFFIC_RANGES } from './history.ts'
import { configDefaults, type SiteConfig } from './schema.ts'

/** Single source of truth for every enumerated choice: types and validators derive from these. */
export const HISTORY_SECTION_TABS = ['all', 'traffic', 'resources', 'probes', 'availability'] as const
export const TRAFFIC_CHART_MODES = ['step', 'bar', 'cum'] as const
export const PROBE_HISTORY_VIEWS = ['merged', 'split'] as const

export type HistorySectionTab = (typeof HISTORY_SECTION_TABS)[number]
export type TrafficChartMode = (typeof TRAFFIC_CHART_MODES)[number]
export type ProbeHistoryView = (typeof PROBE_HISTORY_VIEWS)[number]

export interface HistoryPreferences {
  section: HistorySectionTab
  trafficMode: TrafficChartMode
  dailyMode: TrafficChartMode
  connSplit: boolean
  probeView: ProbeHistoryView
  showProbeBand: boolean
  resHours: number
  trafficHours: number
  dailyHours: number
  availDays: number
}

export type HistoryPreferenceOverrides = Partial<HistoryPreferences>
type HistoryRangeConfig = Pick<SiteConfig,
  'defaultRange' | 'defaultTrafficRange' | 'defaultDailyTrafficRange' | 'defaultAvailabilityDays'
>

const DISPLAY_DEFAULTS: Pick<HistoryPreferences,
  'section' | 'trafficMode' | 'dailyMode' | 'connSplit' | 'probeView' | 'showProbeBand'
> = {
  section: 'all',
  trafficMode: 'step',
  dailyMode: 'bar',
  connSplit: false,
  probeView: 'merged',
  showProbeBand: true,
}

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  values.some(v => v === value)

const validators: { [K in keyof HistoryPreferences]: (value: unknown) => boolean } = {
  section: value => isOneOf(HISTORY_SECTION_TABS, value),
  trafficMode: value => isOneOf(TRAFFIC_CHART_MODES, value),
  dailyMode: value => isOneOf(TRAFFIC_CHART_MODES, value),
  connSplit: value => typeof value === 'boolean',
  probeView: value => isOneOf(PROBE_HISTORY_VIEWS, value),
  showProbeBand: value => typeof value === 'boolean',
  resHours: value => RESOURCE_RANGES.some(r => r.hours === value),
  trafficHours: value => TRAFFIC_RANGES.some(r => r.hours === value),
  dailyHours: value => DAILY_TRAFFIC_RANGES.some(r => r.hours === value),
  availDays: value => AVAILABILITY_RANGES.some(r => r.days === value),
}

export function isValidHistoryPreference<K extends keyof HistoryPreferences>(
  key: K,
  value: unknown,
): value is HistoryPreferences[K] {
  return Object.hasOwn(validators, key) && validators[key](value)
}

/** Retain only known, valid own fields; never coerce saved preference values. */
export function pickValidHistoryPreferences(raw: unknown): HistoryPreferenceOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const record = raw as Record<string, unknown>
  const valid: Record<string, unknown> = {}
  for (const key of Object.keys(validators) as (keyof HistoryPreferences)[]) {
    if (Object.hasOwn(record, key) && isValidHistoryPreference(key, record[key])) {
      valid[key] = record[key]
    }
  }
  return valid as HistoryPreferenceOverrides
}

function rangeValues(config: HistoryRangeConfig) {
  return {
    resHours: Number(config.defaultRange),
    trafficHours: Number(config.defaultTrafficRange),
    dailyHours: Number(config.defaultDailyTrafficRange),
    availDays: config.defaultAvailabilityDays,
  }
}

/** Explicit choices override effective site/local defaults; missing fields remain configurable. */
export function resolveHistoryPreferences(
  overrides: HistoryPreferenceOverrides,
  config: HistoryRangeConfig,
): HistoryPreferences {
  return {
    ...DISPLAY_DEFAULTS,
    ...rangeValues(configDefaults),
    ...pickValidHistoryPreferences(rangeValues(config)),
    ...pickValidHistoryPreferences(overrides),
  }
}

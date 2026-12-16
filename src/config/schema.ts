import {
  DEFAULT_API_BASE,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_PROBE_LIMIT,
  MAX_EXPIRY_REMINDER_DAYS,
  MAX_PING_PROBES,
  MIN_PING_PROBES,
  MIN_POLL_INTERVAL_MS,
} from './constants.ts'

export type SiteConfig = {
  siteName: string
  logoUrl: string
  /** Base path (or absolute URL) for Bling node endpoints, default `/api/v1/nodes`. */
  apiBase: string
  /** `auto` tries `/stream` then `/stats`; `off` uses HTTP polling only; or an explicit path/URL. */
  wsPath: string
  pollIntervalMs: number
  defaultTheme: 'system' | 'light' | 'dark'
  cardLayout: 'grid' | 'list'
  animatedBackground: boolean
  pixelFont: boolean
  notice: string
  showSummary: boolean
  expiryReminderDays: number
  showPrice: boolean
  hideOffline: boolean
  showPing: boolean
  showPingSparkline: boolean
  pingProbes: number
  pingNames: string
  defaultRange: '1' | '6' | '24' | '168' | '720' | '1440'
  defaultTrafficRange: '1' | '6' | '24' | '72'
  defaultDailyTrafficRange: '168' | '720' | '2160' | '8760'
  defaultAvailabilityDays: 14 | 30 | 60 | 90
}

export type LocalConfig = Pick<
  SiteConfig,
  | 'cardLayout'
  | 'animatedBackground'
  | 'pixelFont'
  | 'showSummary'
  | 'showPrice'
  | 'hideOffline'
  | 'showPing'
  | 'showPingSparkline'
  | 'pingProbes'
  | 'pingNames'
  | 'expiryReminderDays'
  | 'defaultRange'
  | 'defaultTrafficRange'
  | 'defaultDailyTrafficRange'
  | 'defaultAvailabilityDays'
>

export type ConfigField = {
  key: keyof SiteConfig
  label: string
  type: 'boolean' | 'number' | 'select' | 'string' | 'text'
  default: SiteConfig[keyof SiteConfig]
  options?: readonly (string | number)[]
  min?: number
  max?: number
  /** Whether a visitor may override this key in localStorage via the settings modal. */
  localEditable?: boolean
}

export const configFields: readonly ConfigField[] = [
  { key: 'siteName', label: '站点名称', type: 'string', default: 'Bling · 像素探针' },
  { key: 'logoUrl', label: '自定义 Logo 地址', type: 'string', default: '' },
  { key: 'apiBase', label: 'API 基础路径', type: 'string', default: DEFAULT_API_BASE },
  { key: 'wsPath', label: 'WebSocket 路径', type: 'string', default: 'auto' },
  { key: 'pollIntervalMs', label: '轮询间隔（毫秒）', type: 'number', default: DEFAULT_POLL_INTERVAL_MS, min: MIN_POLL_INTERVAL_MS, max: 60000 },
  { key: 'defaultTheme', label: '默认配色', type: 'select', default: 'system', options: ['system', 'light', 'dark'] },
  { key: 'cardLayout', label: '默认布局', type: 'select', default: 'grid', options: ['grid', 'list'], localEditable: true },
  { key: 'animatedBackground', label: '背景动态效果', type: 'boolean', default: true, localEditable: true },
  { key: 'pixelFont', label: '中文像素字体', type: 'boolean', default: true, localEditable: true },
  { key: 'notice', label: '首页公告', type: 'text', default: '' },
  { key: 'showSummary', label: '显示概览', type: 'boolean', default: true, localEditable: true },
  { key: 'expiryReminderDays', label: '到期提醒天数', type: 'number', default: 7, min: 0, max: MAX_EXPIRY_REMINDER_DAYS, localEditable: true },
  { key: 'showPrice', label: '显示价格与周期', type: 'boolean', default: true, localEditable: true },
  { key: 'hideOffline', label: '隐藏离线节点', type: 'boolean', default: false, localEditable: true },
  { key: 'showPing', label: '显示探测延迟', type: 'boolean', default: true, localEditable: true },
  { key: 'showPingSparkline', label: '卡片延迟历史条', type: 'boolean', default: true, localEditable: true },
  { key: 'pingProbes', label: '卡片延迟线路数', type: 'number', default: DEFAULT_PROBE_LIMIT, min: MIN_PING_PROBES, max: MAX_PING_PROBES, localEditable: true },
  { key: 'pingNames', label: '指定延迟线路', type: 'string', default: '', localEditable: true },
  { key: 'defaultRange', label: '默认资源/探测范围', type: 'select', default: '6', options: ['1', '6', '24', '168', '720', '1440'], localEditable: true },
  { key: 'defaultTrafficRange', label: '默认 3 分钟流量范围', type: 'select', default: '24', options: ['1', '6', '24', '72'], localEditable: true },
  { key: 'defaultDailyTrafficRange', label: '默认每日流量范围', type: 'select', default: '720', options: ['168', '720', '2160', '8760'], localEditable: true },
  { key: 'defaultAvailabilityDays', label: '默认可用率天数', type: 'select', default: 30, options: [14, 30, 60, 90], localEditable: true },
] as const

export const configDefaults = Object.fromEntries(
  configFields.map(f => [f.key, f.default]),
) as SiteConfig

export function fits(field: ConfigField, value: unknown): boolean {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity)
    case 'select':
      return Boolean(field.options?.some(o => o === value))
    case 'string':
    case 'text':
      return typeof value === 'string'
  }
}

export function pickValidConfig(raw: unknown, onlyLocal = false): Partial<SiteConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const record = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const field of configFields) {
    if (onlyLocal && !field.localEditable) continue
    if (Object.hasOwn(record, field.key) && fits(field, record[field.key])) {
      out[field.key] = record[field.key]
    }
  }
  return out as Partial<SiteConfig>
}

export function diffLocalOverrides(base: SiteConfig, next: Partial<SiteConfig>): Partial<SiteConfig> {
  const cleaned = pickValidConfig(next, true)
  const diff: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(cleaned)) {
    if (base[k as keyof SiteConfig] !== v) diff[k] = v
  }
  return diff as Partial<SiteConfig>
}

export function extractLocalConfig(src: SiteConfig): LocalConfig {
  return {
    cardLayout: src.cardLayout,
    animatedBackground: src.animatedBackground,
    pixelFont: src.pixelFont,
    showSummary: src.showSummary,
    showPrice: src.showPrice,
    hideOffline: src.hideOffline,
    showPing: src.showPing,
    showPingSparkline: src.showPingSparkline,
    pingProbes: src.pingProbes,
    pingNames: src.pingNames,
    expiryReminderDays: src.expiryReminderDays,
    defaultRange: src.defaultRange,
    defaultTrafficRange: src.defaultTrafficRange,
    defaultDailyTrafficRange: src.defaultDailyTrafficRange,
    defaultAvailabilityDays: src.defaultAvailabilityDays,
  }
}

export function clampLocalConfig(input: LocalConfig): LocalConfig {
  return {
    ...input,
    expiryReminderDays: Math.min(MAX_EXPIRY_REMINDER_DAYS, Math.max(0, Math.floor(Number(input.expiryReminderDays) || 0))),
    pingProbes: Math.min(MAX_PING_PROBES, Math.max(MIN_PING_PROBES, Math.floor(Number(input.pingProbes) || DEFAULT_PROBE_LIMIT))),
  }
}

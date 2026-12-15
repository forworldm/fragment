import { computed, shallowRef } from 'vue'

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
  { key: 'apiBase', label: 'API 基础路径', type: 'string', default: '/api/v1/nodes' },
  { key: 'wsPath', label: 'WebSocket 路径', type: 'string', default: 'auto' },
  { key: 'pollIntervalMs', label: '轮询间隔（毫秒）', type: 'number', default: 2000, min: 1000, max: 60000 },
  { key: 'defaultTheme', label: '默认配色', type: 'select', default: 'system', options: ['system', 'light', 'dark'] },
  { key: 'cardLayout', label: '默认布局', type: 'select', default: 'grid', options: ['grid', 'list'], localEditable: true },
  { key: 'animatedBackground', label: '背景动态效果', type: 'boolean', default: true, localEditable: true },
  { key: 'pixelFont', label: '中文像素字体', type: 'boolean', default: true, localEditable: true },
  { key: 'notice', label: '首页公告', type: 'text', default: '' },
  { key: 'showSummary', label: '显示概览', type: 'boolean', default: true, localEditable: true },
  { key: 'expiryReminderDays', label: '到期提醒天数', type: 'number', default: 7, min: 0, max: 365, localEditable: true },
  { key: 'showPrice', label: '显示价格与周期', type: 'boolean', default: true, localEditable: true },
  { key: 'hideOffline', label: '隐藏离线节点', type: 'boolean', default: false, localEditable: true },
  { key: 'showPing', label: '显示探测延迟', type: 'boolean', default: true, localEditable: true },
  { key: 'showPingSparkline', label: '卡片延迟历史条', type: 'boolean', default: true, localEditable: true },
  { key: 'pingProbes', label: '卡片延迟线路数', type: 'number', default: 3, min: 1, max: 6, localEditable: true },
  { key: 'pingNames', label: '指定延迟线路', type: 'string', default: '', localEditable: true },
  { key: 'defaultRange', label: '默认资源/探测范围', type: 'select', default: '6', options: ['1', '6', '24', '168', '720', '1440'], localEditable: true },
  { key: 'defaultTrafficRange', label: '默认 3 分钟流量范围', type: 'select', default: '24', options: ['1', '6', '24', '72'], localEditable: true },
  { key: 'defaultDailyTrafficRange', label: '默认每日流量范围', type: 'select', default: '720', options: ['168', '720', '2160', '8760'], localEditable: true },
  { key: 'defaultAvailabilityDays', label: '默认可用率天数', type: 'select', default: 30, options: [14, 30, 60, 90], localEditable: true },
] as const

export const configDefaults = Object.fromEntries(
  configFields.map(f => [f.key, f.default]),
) as SiteConfig

export const LOCAL_CONFIG_KEY = 'bling-pixel-prefs-v1'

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

/** Operator-supplied static config (`./config.json` + `window.__BLING_PIXEL_CONFIG__`). */
export const baseConfig = shallowRef<SiteConfig>({ ...configDefaults })
/** Visitor-level display preferences stored in localStorage. */
export const localOverrides = shallowRef<Partial<SiteConfig>>({})
/** Effective merged configuration. */
export const config = shallowRef<SiteConfig>({ ...configDefaults })

export const hasLocalOverrides = computed(() => Object.keys(localOverrides.value).length > 0)

function syncMerged() {
  config.value = { ...baseConfig.value, ...localOverrides.value }
}

function readLocalOverrides(): Partial<SiteConfig> {
  try {
    const raw = localStorage.getItem(LOCAL_CONFIG_KEY)
    return raw ? pickValidConfig(JSON.parse(raw), true) : {}
  }
  catch {
    return {}
  }
}

export function saveLocalOverrides(next: Partial<SiteConfig>): void {
  const cleaned = pickValidConfig(next, true)
  const diff: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(cleaned)) {
    if (baseConfig.value[k as keyof SiteConfig] !== v) diff[k] = v
  }
  localOverrides.value = diff as Partial<SiteConfig>
  try {
    if (Object.keys(diff).length) localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(diff))
    else localStorage.removeItem(LOCAL_CONFIG_KEY)
  }
  catch { /* private mode */ }
  syncMerged()
}

export function resetLocalOverrides(): void {
  saveLocalOverrides({})
}

declare global {
  interface Window {
    __BLING_PIXEL_CONFIG__?: Partial<SiteConfig>
  }
}

/**
 * Loads optional `./config.json` (static file next to `index.html`), then merges
 * `window.__BLING_PIXEL_CONFIG__` and visitor-local display overrides.
 * Missing or malformed `config.json` cleanly falls back to defaults.
 */
export async function loadConfig(): Promise<SiteConfig> {
  let fileCfg: Partial<SiteConfig> = {}
  try {
    const res = await fetch('./config.json', { cache: 'no-store' })
    const ct = res.headers.get('content-type') ?? ''
    if (res.ok && ct.includes('json')) {
      fileCfg = pickValidConfig(await res.json())
    }
  }
  catch { /* defaults */ }
  const winCfg = typeof window !== 'undefined' ? pickValidConfig(window.__BLING_PIXEL_CONFIG__) : {}
  baseConfig.value = { ...configDefaults, ...fileCfg, ...winCfg }
  localOverrides.value = readLocalOverrides()
  syncMerged()
  return config.value
}

export function normalizedApiBase(): string {
  const raw = config.value.apiBase.trim() || '/api/v1/nodes'
  return raw.replace(/\/+$/, '')
}

import { configDefaults, configFields, fits, type SiteConfig } from '../api/config.ts'

export const CONFIG_FILE_LIMIT = 256 * 1024
const FORMAT = 'bling-pixel-config'

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Export a clean `config.json` that can be placed directly into `dist/config.json`. */
export function exportDeployConfig(cfg: SiteConfig): string {
  return `${JSON.stringify(cfg, null, 2)}\n`
}

/**
 * Validate and parse either a plain `config.json` object or a wrapped
 * `{ format: 'bling-pixel-config', version: 1, config: { ... } }` backup.
 */
export function parseImportedConfig(text: string): { values: SiteConfig, ignored: number } {
  if (new TextEncoder().encode(text).length > CONFIG_FILE_LIMIT) {
    throw new Error('配置文件不能超过 256 KiB')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  }
  catch {
    throw new Error('配置文件不是有效的 JSON')
  }
  if (!isObject(parsed)) throw new Error('配置内容必须是 JSON 对象')

  const settings = parsed.format === FORMAT && isObject(parsed.config)
    ? parsed.config
    : parsed

  if ('format' in parsed && parsed.format !== FORMAT) {
    throw new Error('配置格式不匹配，请选择 Bling Pixel 的 config.json')
  }

  for (const field of configFields) {
    if (Object.hasOwn(settings, field.key) && !fits(field, settings[field.key])) {
      throw new Error(`「${field.label}」(${field.key}) 的类型、选项或范围无效`)
    }
  }

  const known = new Set<string>(configFields.map(f => f.key))
  const ignored = Object.keys(settings).filter(k => !known.has(k)).length
  const values = {
    ...configDefaults,
    ...Object.fromEntries(
      configFields
        .filter(f => Object.hasOwn(settings, f.key))
        .map(f => [f.key, settings[f.key]]),
    ),
  } as SiteConfig

  return { values, ignored }
}

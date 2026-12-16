import { pickValidConfig, type SiteConfig } from '../config/schema.ts'

declare global {
  interface Window {
    __BLING_PIXEL_CONFIG__?: Partial<SiteConfig>
  }
}

/**
 * Fetches optional static `./config.json` (next to `index.html`).
 * Missing or malformed responses cleanly yield an empty partial config.
 */
export async function fetchSiteConfig(fetchImpl: typeof fetch = fetch): Promise<Partial<SiteConfig>> {
  try {
    const res = await fetchImpl('./config.json', { cache: 'no-store' })
    const ct = res.headers.get('content-type') ?? ''
    if (res.ok && ct.includes('json')) {
      return pickValidConfig(await res.json())
    }
  }
  catch { /* fall back to defaults */ }
  return {}
}

export function readWindowConfig(): Partial<SiteConfig> {
  return typeof window !== 'undefined' ? pickValidConfig(window.__BLING_PIXEL_CONFIG__) : {}
}

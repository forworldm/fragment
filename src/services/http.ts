import { DEFAULT_API_BASE } from '../config/constants.ts'
import type { BlingProblem } from '../types/api.ts'
import { BlingApiError, isAbortError } from './errors.ts'

export function normalizeApiBase(apiBase: string): string {
  const raw = apiBase.trim() || DEFAULT_API_BASE
  return raw.replace(/\/+$/, '')
}

/**
 * Encode each path segment independently with a single `encodeURIComponent`.
 * `a/b` -> `a%2Fb`, `a%2Fb` -> `a%252Fb`, `a+b` -> `a%2Bb` (decoded once by Bling).
 */
export function buildNodeStatsUrl(apiBase: string, nodeId: string): string {
  return `${apiBase}/stats/${encodeURIComponent(nodeId)}`
}

export function buildHistoryUrl(
  apiBase: string,
  nodeId: string,
  segments: readonly string[],
  query: Record<string, number | string>,
): string {
  const tail = segments.map(s => encodeURIComponent(s)).join('/')
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    params.append(k, String(v))
  }
  return `${apiBase}/${encodeURIComponent(nodeId)}/history/${tail}?${params.toString()}`
}

function isJsonContentType(ct: string | null): boolean {
  if (!ct) return false
  const lower = ct.toLowerCase()
  return lower.includes('application/json') || lower.includes('+json')
}

/**
 * Inspects status and Content-Type before parsing JSON.
 * Bling uses `application/problem+json` for structured errors and returns
 * HTTP 403 with an empty body for unmatched routes or methods.
 */
export async function parseBlingFailure(res: Response): Promise<BlingApiError> {
  const { status } = res
  const ct = res.headers.get('content-type')
  let problem: BlingProblem | null = null
  if (isJsonContentType(ct)) {
    problem = await res.json().catch(() => null) as BlingProblem | null
  }
  const code = typeof problem?.code === 'string' && problem.code
    ? problem.code
    : status === 503 ? 'storage_unavailable'
      : status === 404 ? 'not_found'
        : status === 403 ? 'forbidden'
          : `http_${status}`
  const parameter = typeof problem?.parameter === 'string' ? problem.parameter : undefined
  const title = typeof problem?.title === 'string' ? problem.title : undefined
  return new BlingApiError(status, code, { parameter, title })
}

export async function fetchBlingJson<T>(
  url: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  let res: Response
  try {
    res = await fetchImpl(url, { credentials: 'same-origin', ...init })
  }
  catch (err) {
    if (isAbortError(err)) throw err
    throw new BlingApiError(0, 'network_error')
  }
  if (!res.ok) throw await parseBlingFailure(res)
  if (!isJsonContentType(res.headers.get('content-type'))) {
    throw new BlingApiError(res.status, 'not_json')
  }
  try {
    return await res.json() as T
  }
  catch {
    throw new BlingApiError(res.status, 'bad_json')
  }
}

import type { BlingProblem } from './types.ts'

export class BlingApiError extends Error {
  readonly status: number
  readonly code: string
  readonly parameter?: string

  constructor(status: number, code: string, message: string, parameter?: string) {
    super(message)
    this.name = 'BlingApiError'
    this.status = status
    this.code = code
    this.parameter = parameter
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string, code?: string }
  return e.name === 'AbortError' || e.code === 'ABORT_ERR'
}

const PROBLEM_MESSAGES: Record<string, (p?: string) => string> = {
  invalid_encoding: p => `路径或参数编码无效${p ? `（${p}）` : ''}`,
  invalid_target: () => '探测目标名称不能为空',
  invalid_range: p => `时间范围无效${p ? `（${p}）` : ''}`,
  invalid_resolution: () => '时间桶分辨率无效（仅支持 60 或 3600 秒）',
  invalid_window: () => '负载统计窗口 window_ms 无效',
  duplicate_parameter: p => `查询参数重复${p ? `（${p}）` : ''}`,
  unknown_parameter: p => `包含不支持的查询参数${p ? `（${p}）` : ''}`,
  range_too_large: () => '请求的时间跨度超过接口上限',
  not_found: () => '节点不存在或该探测目标尚未写入历史库',
  internal_error: () => '服务端内部错误（HTTP 500）',
  storage_unavailable: () => '历史存储未启用、暂不可用或读取超时（HTTP 503）',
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
  const describe = PROBLEM_MESSAGES[code]
  if (describe) return new BlingApiError(status, code, describe(parameter), parameter)
  if (status === 403) return new BlingApiError(403, 'forbidden', '请求路径或方法未匹配（HTTP 403）')
  if (status >= 500) return new BlingApiError(status, code, `服务暂时不可用（HTTP ${status}）`, parameter)
  return new BlingApiError(status, code, problem?.title ? `${problem.title}（HTTP ${status}）` : `请求失败（HTTP ${status}）`, parameter)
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
    throw new BlingApiError(0, 'network_error', '网络连接失败')
  }
  if (!res.ok) throw await parseBlingFailure(res)
  if (!isJsonContentType(res.headers.get('content-type'))) {
    throw new BlingApiError(res.status, 'not_json', '服务端返回的不是 JSON 数据')
  }
  try {
    return await res.json() as T
  }
  catch {
    throw new BlingApiError(res.status, 'bad_json', '响应 JSON 解析失败')
  }
}

import type { ApiErrorInfo } from '../types/api.ts'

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
  unauthorized: () => '未授权（401）',
  internal_error: () => '服务端内部错误（HTTP 500）',
  storage_unavailable: () => '历史存储未启用、暂不可用或读取超时（HTTP 503）',
  network_error: () => '网络连接失败',
  not_json: () => '服务端返回的不是 JSON 数据',
  bad_json: () => '响应 JSON 解析失败',
  bad_payload: () => '历史接口响应结构无效',
  bad_snapshot: () => '节点快照格式无效',
  bad_discovery: () => '节点发现响应格式无效',
}

export function isApiErrorInfo(err: unknown): err is ApiErrorInfo {
  return Boolean(
    err
    && typeof err === 'object'
    && (err as Partial<ApiErrorInfo>).isBlingApiError === true
    && typeof (err as Partial<ApiErrorInfo>).code === 'string'
    && typeof (err as Partial<ApiErrorInfo>).status === 'number',
  )
}

export function describeApiProblem(info: Pick<ApiErrorInfo, 'status' | 'code' | 'parameter' | 'title'>): string {
  const describe = PROBLEM_MESSAGES[info.code]
  if (describe) return describe(info.parameter)
  if (info.status === 403) return '请求路径或方法未匹配（HTTP 403）'
  if (info.status >= 500) return `服务暂时不可用（HTTP ${info.status}）`
  return info.title ? `${info.title}（HTTP ${info.status}）` : `请求失败（HTTP ${info.status}）`
}

export function formatApiError(err: unknown, fallback: string): string {
  if (isApiErrorInfo(err)) return describeApiProblem(err)
  return err instanceof Error ? err.message : fallback
}

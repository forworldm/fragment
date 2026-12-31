import type { AuthFailure } from '../types/auth.ts'

const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials: '用户名或密码错误',
  unauthorized: '网站登录状态无效或已过期，请重新登录',
  forbidden_origin: '来源校验未通过（forbidden_origin），请检查访问域名配置',
  auth_busy: '登录处理繁忙，请稍后重试',
  auth_storage_unavailable: '认证存储暂不可用，请稍后重试（当前会话状态保持不变）',
  network: '网络请求失败，请检查连接后重试',
  invalid_request: '请填写非空的用户名和密码',
  payload_too_large: '请求内容过长（超过 4096 字节）',
  bad_response: '认证服务返回了无法识别的响应',
  auth_disabled: '当前部署未启用网站认证，可直接浏览公开数据并使用节点 TOTP 连接终端。',
}

export function authErrorText(error: AuthFailure | null): string {
  if (!error) return ''
  const text = AUTH_ERRORS[error.code] ?? `认证请求失败（HTTP ${error.status}）`
  return error.retryAfter ? `${text}（${error.retryAfter}s 后重试）` : text
}

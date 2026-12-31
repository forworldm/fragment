import type { AuthFailure, AuthState } from '../contract/access'

const errors: Record<string, string> = {
  invalid_credentials: '用户名或密码错误',
  unauthorized: '网站登录状态无效或已过期，请重新登录',
  forbidden_origin: '来源校验未通过（forbidden_origin），请检查访问域名配置',
  auth_busy: '登录处理繁忙，请稍后重试',
  auth_storage_unavailable: '认证存储暂不可用，请稍后重试。当前登录状态不变',
  network: '网络请求失败，请检查连接后重试',
  invalid_request: '请填写用户名和密码',
  payload_too_large: '请求内容过长，超过 4096 字节',
  bad_response: '认证服务返回了无法识别的响应',
  auth_disabled: '当前部署未启用网站登录',
}
export function accessError(error: AuthFailure | null) {
  if (!error) return ''
  const text = errors[error.code] ?? `认证请求失败（HTTP ${error.status}）`
  return error.retryAfter ? `${text}（${error.retryAfter} 秒后重试）` : text
}

export type Gaze = 'open' | 'closed'
/** She sleeps with a finger on her lips, so typing a password is the one moment she should. */
export function greeting(state: AuthState, secret: 'off' | 'hidden' | 'shown'): [gaze: Gaze, line: string] {
  if (state.kind === 'authenticated') return ['open', '签到好了，今天也请多指教。']
  if (state.busy) return ['closed', '正在核对，稍等。']
  if (secret === 'hidden') return ['closed', '嘘，我闭上眼，不看。']
  if (secret === 'shown') return ['open', '是你让我看的。']
  if (state.error?.code === 'invalid_credentials') return ['open', '好像对不上，再试一次？']
  if (state.error) return ['open', '没能签到，先看看下面的提示。']
  if (state.kind === 'disabled') return ['open', '这里没有门禁，随便坐。']
  return ['open', '来签个到吧。']
}

/** "还剩 6 天 3 小时": coarse on purpose, the exact time stands next to it. */
export function remaining(until: number, now: number) {
  const minutes = Math.floor((until - now) / 60000)
  if (minutes < 1) return '即将到期'
  const hours = Math.floor(minutes / 60),
    days = Math.floor(hours / 24)
  return (
    '还剩 ' +
    (days ? `${days} 天 ${hours % 24} 小时` : hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分钟`)
  )
}

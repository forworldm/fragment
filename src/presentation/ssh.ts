/** WebSSH copy and tones. Plain Chinese first; the game flavour is decoration only. */
import type { SessionSnapshot, SshHint, SshTabView } from '../types/ssh.ts'

export const SSH_ERRORS: Record<string, string> = {
  auth_failed: '验证码未通过（可能已过期或已使用）。请输入新的动态验证码。',
  token_invalid: '恢复令牌已失效或原终端已结束。可用新的节点 TOTP 接管，或新建终端。',
  locked: 'TOTP 验证处于锁定期，请稍后手动重试。',
  limit_reached: '暂时无法新建终端（已达上限），请稍后重试。',
  unavailable: 'WebSSH 暂不可用或远端未就绪，请稍后重试。',
  bad_totp_format: '请输入验证码（最多 16 字节）。',
  ws_failed: '终端连接失败。若站点要求登录，请先从顶栏登录，再输入新的节点 TOTP 重试。',
  start_failed: '远端终端启动失败。',
  protocol_error: '终端协议校验未通过，已停止本次连接。',
  local_error: '本地终端处理失败，已停止本次连接。',
  policy_closed: '连接被对端按策略关闭，已停止自动重连。',
  invalid_request: '连接参数不被接受。',
  unsupported_version: '服务端不支持当前终端协议版本。',
  unsupported_mode: '服务端不支持该连接模式。',
  unknown: '服务端返回了未知错误。',
  retry_exhausted: '自动重连次数已用尽。若站点登录已过期，请从顶栏重新登录后点击重连。',
  rate_limited: '重连过于频繁，请稍后再试。',
  drain_stalled: '终端输出处理停滞，可稍后重试。',
  terminate_not_sent: '结束请求未发送（连接已失效）。',
  signed_out: '网站已退出登录，连接已关闭。',
  login_required: '网站会话已过期，自动重连已暂停；请从顶栏重新登录后自动恢复。',
}

export const sshErrorText = (code: string): string => (code ? SSH_ERRORS[code] ?? SSH_ERRORS.unknown! : '')

const PHASE_TEXT: Record<SessionSnapshot['phase'], string> = {
  auth: '待验证 · 请输入节点 TOTP',
  connecting: '正在建立连接…',
  draining: '正在处理剩余输出…',
  retry_wait: '网络波动，等待重连…',
  replaying: '读档中 · 正在恢复终端内容（输入暂时关闭）…',
  ready: '已连接',
  disconnected: '已断开',
  failed: '连接异常',
  ended: '会话已结束',
}

export function sshStatusText(state: SessionSnapshot): string {
  const notice = state.notice === 'truncated' ? ' · 部分历史输出已超出保留范围'
    : state.notice === 'input_overflow' ? ' · 输入过多，本次输入未发送' : ''
  if (state.phase === 'ready' && state.reattached) return `已接管并恢复${notice}`
  if (state.phase === 'retry_wait') return `网络波动，正在自动重连（第 ${state.attempt} 次）…`
  const detail = state.phase === 'disconnected' || state.phase === 'failed' ? sshErrorText(state.error) : ''
  return `${PHASE_TEXT[state.phase]}${detail ? ` · ${detail}` : ''}${notice}`
}

export type SshTone = 'ready' | 'busy' | 'error' | 'idle'

export function sshTone(phase: SessionSnapshot['phase']): SshTone {
  if (phase === 'ready') return 'ready'
  if (phase === 'connecting' || phase === 'replaying' || phase === 'retry_wait' || phase === 'draining') return 'busy'
  return phase === 'failed' || phase === 'disconnected' ? 'error' : 'idle'
}

export const tabLabel = ({ name, seq }: { name?: string, seq?: number }): string =>
  name || (seq ? `终端 ${seq}` : '终端')

export const hintTimeText = (hint: SshHint, format: (ms: number) => string): string =>
  hint.closedAt ? `关闭时间 ${format(hint.closedAt)}` : `最近记录 ${format(hint.savedAt)}`

export const END_TEXT: Record<string, { title: string, detail: string }> = {
  shell_exit: { title: 'GAME OVER', detail: '远端 Shell 已退出（shell_exit），终端会话已结束。' },
  user_terminate: { title: 'SEE YOU', detail: '远端报告该终端已按结束指令终止（user_terminate）。' },
  terminate_sent: { title: 'SEE YOU', detail: '已发送结束请求，未确认送达。终端会话已结束。' },
}

export function authFormCopy(tab: SshTabView, attach: boolean) {
  const connecting = tab.form.pending && (tab.phase === 'connecting' || tab.phase === 'draining')
  return {
    connecting,
    title: attach ? '用新 TOTP 接管原终端' : '输入节点 TOTP 建立新终端',
    description: attach ? '向已有会话发起接管，恢复终端输出流。' : '请输入此节点的动态验证码（TOTP），用于新建终端连接。',
    submit: tab.loading ? '加载中…' : connecting ? '连接中…' : attach ? '接管' : '连接',
  }
}

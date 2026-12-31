import type { SessionSnapshot, SshHint, SshTabView } from '../contract/terminal'
import type { Look } from '../contract/site'
import { time } from './format'

const errors: Record<string, string> = {
  auth_failed: '验证码未通过，可能已过期或用过。请输入新的动态验证码。',
  token_invalid: '恢复令牌已失效，或原终端已结束。可用新的节点 TOTP 接管，也可以新建终端。',
  locked: 'TOTP 验证处于锁定期，请稍后手动重试。',
  limit_reached: '暂时无法新建终端（已达上限），请稍后重试。',
  unavailable: 'WebSSH 暂不可用或远端未就绪，请稍后重试。',
  bad_totp_format: '请输入验证码，最多 16 字节。',
  ws_failed: '终端连接失败。若站点要求登录，请先从顶栏登录，再输入新的节点 TOTP。',
  start_failed: '远端终端启动失败。',
  protocol_error: '终端协议校验未通过，已停止本次连接。',
  local_error: '本地终端处理失败，已停止本次连接。',
  policy_closed: '连接被对端按策略关闭，已停止自动重连。',
  invalid_request: '连接参数不被接受。',
  unsupported_version: '服务端不支持当前终端协议版本。',
  unsupported_mode: '服务端不支持该连接模式。',
  unknown: '服务端返回了未知错误。',
  retry_exhausted: '自动重连次数已用尽。若网站登录已过期，请重新登录后点击重连。',
  rate_limited: '重连过于频繁，请稍后再试。',
  drain_stalled: '终端输出处理停滞，可稍后重试。',
  terminate_not_sent: '结束请求未发送，连接已失效。',
  signed_out: '网站已退出登录，连接已关闭。',
  login_required: '网站登录已过期，自动重连已暂停。从顶栏重新登录后会自动恢复。',
}
export const sshError = (code: string) => (code ? (errors[code] ?? errors.unknown) : '')

const phases: Record<SessionSnapshot['phase'], string> = {
  auth: '待验证 · 请输入节点 TOTP',
  connecting: '正在建立连接',
  draining: '正在处理剩余输出',
  retry_wait: '等待重连',
  replaying: '正在恢复终端内容，输入暂时关闭',
  ready: '已连接',
  disconnected: '已断开',
  failed: '连接异常',
  ended: '会话已结束',
}
const notices = {
  '': '',
  truncated: ' · 部分历史输出已超出保留范围',
  input_overflow: ' · 输入过多，本次输入未发送',
}
export function sshStatus(s: SessionSnapshot) {
  if (s.phase === 'ready' && s.reattached) return '已接管并恢复' + notices[s.notice]
  if (s.phase === 'retry_wait') return `网络波动，正在自动重连（第 ${s.attempt} 次）`
  const detail = s.phase === 'disconnected' || s.phase === 'failed' ? sshError(s.error) : ''
  return phases[s.phase] + (detail && ' · ' + detail) + notices[s.notice]
}
export type Tone = 'ready' | 'busy' | 'error' | 'rest'
export function sshTone(phase: SessionSnapshot['phase']): Tone {
  if (phase === 'ready') return 'ready'
  if (phase === 'disconnected' || phase === 'failed') return 'error'
  return phase === 'auth' || phase === 'ended' ? 'rest' : 'busy'
}
export const tabName = ({ name, seq }: { name?: string; seq?: number }) =>
  name || (seq ? `终端 ${seq}` : '终端')
export const hintTime = (hint: SshHint) =>
  hint.closedAt ? `关闭时间 ${time(hint.closedAt)}` : `最近记录 ${time(hint.savedAt)}`

export const endings: Record<string, [title: string, detail: string]> = {
  shell_exit: ['SIGNAL OFF', '远端 Shell 已退出，终端会话已结束。'],
  user_terminate: ['SESSION CLOSED', '远端报告该终端已按结束指令终止。'],
  terminate_sent: ['SESSION CLOSED', '已发送结束请求，未确认送达。本页的终端会话已结束。'],
}
export function gateText(tab: SshTabView, attach: boolean) {
  const dialing = tab.form.pending && (tab.phase === 'connecting' || tab.phase === 'draining')
  return {
    dialing,
    title: attach ? '用新 TOTP 接管原终端' : '输入节点 TOTP 建立新终端',
    note: attach
      ? '接管后恢复原终端的输出，不会重新执行命令。'
      : '请输入此节点的动态验证码（TOTP），用于新建终端连接。',
    submit: tab.loading ? '加载中' : dialing ? '连接中' : attach ? '接管' : '连接',
  }
}

// The study's monitors are dark in every palette, and so is the terminal. Only the glass and the cursor change.
const glass: Record<Look, [light: string, dark: string, cursor: string, selection: string]> = {
  ice: ['#0f2133', '#08121f', '#68e0e6', '#2b5674'],
  rose: ['#2a191d', '#150a0f', '#f0bfae', '#5e3a43'],
  white: ['#1d1e22', '#0e0f11', '#d6dae0', '#474b53'],
  classic: ['#1a1d33', '#0d1322', '#a497ff', '#3e3f73'],
}
export function terminalPalette(look: Look, dark: boolean): Readonly<Record<string, string>> {
  const [day, night, cursor, selectionBackground] = glass[look],
    background = dark ? night : day
  return {
    background,
    foreground: '#e4ecf5',
    cursor,
    cursorAccent: background,
    selectionBackground,
    black: '#1b2634',
    red: '#ff8fa3',
    green: '#86d6a8',
    yellow: '#f2c37e',
    blue: '#8fb7ff',
    magenta: '#c3a6ff',
    cyan: '#68e0e6',
    white: '#d5dfea',
    brightBlack: '#8295ab',
    brightRed: '#ffb0be',
    brightGreen: '#a9e8c3',
    brightYellow: '#ffdca6',
    brightBlue: '#b3ceff',
    brightMagenta: '#dac7ff',
    brightCyan: '#9bf0f3',
    brightWhite: '#ffffff',
  }
}

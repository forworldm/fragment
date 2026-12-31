import type { SshTabView } from '../contract/terminal'
import type { Pose } from './characters'

export interface Cue {
  pose: Pose
  line: string
}
/** The study consumes only presentation cues and node totals, not terminal forms or sessions. */
export interface RoomRemote {
  tabs: number
  live: number
  working: boolean
  cue: { key: string; line: string } | null
}
export function roomRemote(tabs: SshTabView[], activeId: string | null): RoomRemote {
  const tab = tabs.find((tab) => tab.id === activeId)
  return {
    tabs: tabs.length,
    live: tabs.filter((tab) => tab.phase === 'ready').length,
    working: tabs.some((tab) => tab.working),
    cue:
      tab && ['ready', 'retry_wait', 'disconnected', 'ended'].includes(tab.phase)
        ? {
            key: `${tab.id}:${tab.phase}:${tab.sessionId}:${tab.error}:${tab.form.error}`,
            line: remoteCue(tab).line,
          }
        : null,
  }
}
const cue = (pose: Pose, line: string): Cue => ({ pose, line })
const refusals: Record<string, Cue> = {
  auth_failed: cue('idle', '这个码不对，等它换一个再报给我。'),
  bad_totp_format: cue('idle', '验证码还没报呢。'),
  token_invalid: cue('idle', '旧钥匙失效了，用新验证码换一把。'),
  locked: cue('coffee', '门锁上了，过一会儿再来。'),
  rate_limited: cue('coffee', '拨得太勤了，歇一会儿。'),
}
/** The resident of the node answers the door. The line follows the session and never replaces its status. */
export function remoteCue(tab: SshTabView): Cue {
  const { phase, error } = tab
  if (tab.form.error) return refusals[tab.form.error] ?? cue('coffee', '没拨通，看看提示再试一次。')
  switch (phase) {
    case 'connecting':
    case 'draining':
      return cue('work', '正在拨过去，稍等。')
    case 'replaying':
      return cue('work', '我把刚才的输出翻给你看，先别敲键盘。')
    case 'ready':
      return cue('work', tab.reattached ? '接上了，刚才的内容还在。' : '连上了，键盘让给你。')
    case 'retry_wait':
      return cue('coffee', '线路断了，我在重拨。')
    case 'disconnected':
      return cue(
        'coffee',
        error === 'login_required' ? '你签到之后，我自动接回去。' : '线挂断了，那边的终端没有关。',
      )
    case 'failed':
      return cue('coffee', '出了点问题，我先停手。')
    case 'ended':
      return cue('sleep', tab.endReason === 'shell_exit' ? '那边收工了，我先眯会儿。' : '今天到这里，辛苦啦。')
    case 'auth':
      return tab.sessionId
        ? cue('idle', '上次的终端还留着，报个新验证码就能接上。')
        : cue('idle', '报一下动态验证码，我给你开门。')
  }
}

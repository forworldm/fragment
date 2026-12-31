import { useState, type FormEvent, type Ref } from 'react'
import { SSH_MAX_TOTP_BYTES, type SshAction, type SshTabView } from '../../contract/terminal'
import { gateText, sshError } from '../../art/terminal'

interface Props {
  tab: SshTabView
  act: (action: SshAction) => void
  field: Ref<HTMLInputElement>
}
/** Node verification. The code lives in this component only and is dropped on submit. */
export function Gate({ tab, act, field }: Props) {
  const [code, setCode] = useState('')
  const attach = !!tab.sessionId && tab.form.authMode !== 'new',
    text = gateText(tab, attach),
    blocked = tab.loading || tab.loadFailed || text.dialing
  function submit(e: FormEvent) {
    e.preventDefault()
    if (blocked) return
    setCode('')
    act({ type: 'submit', id: tab.id, code })
  }
  return (
    <div className="tty-gate" data-kind="totp">
      <span className="kicker">
        <i />
        {attach ? 'RESUME' : 'NEW SESSION'}
      </span>
      <h3>{text.title}</h3>
      <p>{text.note}</p>
      {tab.sessionId && (
        <div className="pills" role="group" aria-label="终端打开方式">
          {(['attach', 'new'] as const).map((mode) => {
            const on = attach === (mode === 'attach')
            return (
              <button
                key={mode}
                type="button"
                className={on ? 'on' : ''}
                aria-pressed={on}
                disabled={text.dialing}
                onClick={() => act({ type: 'form', id: tab.id, mode })}
              >
                {mode === 'attach' ? '接管原会话' : '新建终端'}
              </button>
            )
          })}
        </div>
      )}
      <form noValidate onSubmit={submit}>
        <input
          ref={field}
          data-totp-input
          inputMode="numeric"
          autoComplete="one-time-code"
          spellCheck={false}
          placeholder="验证码"
          aria-label="节点动态验证码 TOTP"
          maxLength={SSH_MAX_TOTP_BYTES}
          value={code}
          disabled={text.dialing}
          onChange={(e) => setCode(e.target.value)}
        />
        <button className="pst-btn primary" type="submit" disabled={blocked}>
          {text.submit}
        </button>
        <div className={'tty-ticks' + (text.dialing ? ' is-dialing' : '')} aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <i key={i} className={i < code.length ? 'on' : ''} />
          ))}
          {code.length > 6 && <small>已输入 {code.length} 位</small>}
        </div>
      </form>
      {tab.form.error && (
        <p className="ac-note bad" role="alert">
          {sshError(tab.form.error)}
        </p>
      )}
      {tab.loadFailed && (
        <button type="button" className="pst-btn" onClick={() => act({ type: 'reload', id: tab.id })}>
          终端组件加载失败，点击重试
        </button>
      )}
      {tab.canResume && (
        <button
          type="button"
          className="pst-btn"
          disabled={text.dialing}
          onClick={() => act({ type: 'retry', id: tab.id })}
        >
          用恢复令牌尝试恢复
        </button>
      )}
      <small>节点 TOTP 与网站登录密码相互独立。用过的验证码不能再次使用。</small>
    </div>
  )
}

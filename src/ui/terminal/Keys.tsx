import type { SshAction } from '../../contract/terminal'

const keys = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['↑', '\x1b[A'],
  ['↓', '\x1b[B'],
  ['←', '\x1b[D'],
  ['→', '\x1b[C'],
  ['Ctrl C', '\x03'],
  ['Ctrl D', '\x04'],
  ['Ctrl Z', '\x1a'],
  ['Ctrl L', '\x0c'],
] as const

export function Keys({
  id,
  enabled,
  act,
  focus,
}: {
  id: string
  enabled: boolean
  act: (action: SshAction) => void
  focus: () => void
}) {
  return (
    <div className="tty-keys" role="group" aria-label="终端辅助按键">
      {keys.map(([label, text]) => (
        <button
          key={label}
          type="button"
          disabled={!enabled}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            act({ type: 'input', id, text })
            focus()
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

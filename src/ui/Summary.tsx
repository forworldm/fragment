import type { ReactNode } from 'react'

export function Tile({
  title,
  value,
  caption,
  extra,
  ledger = false,
}: {
  title: string
  value: ReactNode
  caption: ReactNode
  extra?: ReactNode
  ledger?: boolean
}) {
  return (
    <div className={'tile card' + (ledger ? ' ledger-tile' : '')}>
      <span>{title}</span>
      <b className="num">{value}</b>
      {extra && <i className="tile-more num">{extra}</i>}
      <em>{caption}</em>
    </div>
  )
}

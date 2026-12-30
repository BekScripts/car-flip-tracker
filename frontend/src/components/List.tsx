import type { ReactNode } from 'react'
import { Link } from 'wouter'
import './List.css'

/** Holds ListRows. */
export function List({ children }: { children: ReactNode }) {
  // Safari drops the list role when the bullets are hidden, unless it is set.
  return (
    <ul className="list" role="list">
      {children}
    </ul>
  )
}

interface RowContent {
  title: ReactNode
  subtitle?: ReactNode
  /** On the right, usually an amount. */
  value?: ReactNode
  /** Above the value, in small type: what the amount is, such as "Paid". */
  valueLabel?: string
  /** Under the value, for example a StageBadge. */
  note?: ReactNode
}

/**
 * A row opens a screen (`to`), does something (`onClick`), or only shows information. The title of
 * a row that opens something takes at most two lines, as the rest is on the screen it opens. A row
 * that opens nothing shows all of it, because it cannot be read anywhere else.
 */
type ListRowProps = RowContent &
  ({ to: string; onClick?: never } | { to?: never; onClick?: () => void })

export function ListRow({
  to,
  onClick,
  title,
  subtitle,
  value,
  valueLabel,
  note,
}: ListRowProps) {
  const opens = to !== undefined || onClick !== undefined
  const content = (
    <>
      <span className="list-row__main">
        <span className={opens ? 'list-row__title list-row__title--two-lines' : 'list-row__title'}>
          {title}
        </span>
        {subtitle !== undefined && <span className="list-row__subtitle">{subtitle}</span>}
      </span>
      {(value !== undefined || note !== undefined) && (
        <span className="list-row__side">
          {valueLabel !== undefined && (
            <>
              <span className="list-row__value-label">{valueLabel}</span>{' '}
            </>
          )}
          {value !== undefined && <span className="list-row__value">{value}</span>}
          {note}
        </span>
      )}
    </>
  )
  let row = <div className="list-row">{content}</div>
  if (to !== undefined) {
    row = (
      <Link to={to} className="list-row list-row--action">
        {content}
      </Link>
    )
  } else if (onClick) {
    row = (
      <button type="button" className="list-row list-row--action" onClick={onClick}>
        {content}
      </button>
    )
  }
  return <li>{row}</li>
}

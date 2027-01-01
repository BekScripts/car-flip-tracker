import { useId, type ReactNode } from 'react'
import './Panel.css'

/**
 * A list or a table with its heading row: the heading on the left, and its one action on the right.
 * It holds a List, a DataTable, a Ledger or an EmptyLine. A single figure does not get a panel.
 */
export function Panel({
  title,
  count,
  action,
  children,
}: {
  title: string
  /** How many things are in it. */
  count?: number
  /** One quiet Button or ButtonLink. */
  action?: ReactNode
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section className="panel" aria-labelledby={titleId}>
      <div className="panel__head">
        <h2 id={titleId}>
          {title}
          {count !== undefined && (
            <>
              {' '}
              <span className="panel__count">{count}</span>
            </>
          )}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

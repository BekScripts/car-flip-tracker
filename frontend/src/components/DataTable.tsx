import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { Link, useLocation } from 'wouter'
import './DataTable.css'

export interface TableColumn<Row> {
  head: string
  cell: (row: Row) => ReactNode
  /** A smaller line under the cell, such as what an amount is. */
  note?: (row: Row) => ReactNode
  /** An amount, a date or a number of days: on the right, and never broken over two lines. */
  amount?: boolean
  /** Its cell in the total row. That row is there when any column has one. */
  total?: ReactNode
}

/**
 * A plain table, at every width: the first column names each row, and amounts are on the right. It
 * only shows what it is given. When it is wider than its place, the table alone scrolls sideways,
 * and then it can be reached with the keyboard. A screen that wants rows on a phone builds those.
 *
 * With `to`, each row opens a screen. The name of the row is the link, for the keyboard, screen
 * readers and a new tab. A plain click elsewhere in the row does the same. The link does not cover
 * the row: in Safari a row cannot hold it in place, and every row would open the last one.
 */
export function DataTable<Row>({
  name,
  columns,
  rows,
  rowKey,
  to,
  picture,
}: {
  /** What the table is, for screen readers. Usually the title of its Panel. */
  name: string
  columns: readonly TableColumn<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string | number
  /** The address a row opens. Its cells then hold nothing else to press. */
  to?: (row: Row) => string
  /** Before the name of each row, for rows that open something. */
  picture?: (row: Row) => ReactNode
}) {
  const [, navigate] = useLocation()
  const ref = useRef<HTMLDivElement>(null)
  const nameId = useId()
  const [scrolls, setScrolls] = useState(false)

  useLayoutEffect(() => {
    const room = ref.current
    const table = room?.firstElementChild
    // jsdom has none, and lays out nothing.
    if (!room || !table || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      setScrolls(room.scrollWidth > room.clientWidth)
    })
    observer.observe(room)
    observer.observe(table)
    return () => {
      observer.disconnect()
    }
  }, [])

  const nameLook = ['table__name']
  if (to) nameLook.push('table__name--wide')
  if (picture) nameLook.push('table__name--picture')

  const look = (column: TableColumn<Row>) => (column.amount === true ? 'table__amount' : undefined)
  const hasTotal = columns.some(({ total }) => total !== undefined)

  return (
    <div
      ref={ref}
      className="table"
      {...(scrolls && { tabIndex: 0, role: 'region', 'aria-labelledby': nameId })}
    >
      <table>
        <caption id={nameId} className="visually-hidden">
          {name}
        </caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.head} scope="col" className={look(column)}>
                {column.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={to && 'table__row--opens'}
              onClick={
                to &&
                ((event) => {
                  if (isPlainClick(event)) navigate(to(row))
                })
              }
            >
              {columns.map((column, index) => {
                const note = column.note?.(row)
                const cell = column.cell(row)
                const content = (
                  <>
                    {to && index === 0 ? (
                      <Link to={to(row)} className="table__link">
                        {cell}
                      </Link>
                    ) : (
                      cell
                    )}
                    {note !== undefined && note !== null && <div className="table__note">{note}</div>}
                  </>
                )
                return index === 0 ? (
                  <th key={column.head} scope="row" className={look(column)}>
                    <div className={nameLook.join(' ')}>
                      {/* The same with and without a picture, so that the link keeps the focus. */}
                      {picture?.(row)}
                      {to ? <div>{content}</div> : content}
                    </div>
                  </th>
                ) : (
                  <td key={column.head} className={look(column)}>
                    {content}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
        {hasTotal && (
          <tfoot>
            <tr>
              {columns.map((column, index) =>
                index === 0 ? (
                  <th key={column.head} scope="row" className={look(column)}>
                    <div className="table__name">{column.total}</div>
                  </th>
                ) : (
                  <td key={column.head} className={look(column)}>
                    {column.total}
                  </td>
                ),
              )}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

/** Not one for a new tab or window, not on a link or a button, and not the end of selecting text. */
function isPlainClick(event: ReactMouseEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.button !== 0) return false
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false
  if (event.target instanceof Element && event.target.closest('a, button') !== null) return false
  return (window.getSelection()?.toString() ?? '') === ''
}

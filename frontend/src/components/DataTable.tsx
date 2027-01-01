import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
 */
export function DataTable<Row>({
  name,
  columns,
  rows,
  rowKey,
}: {
  /** What the table is, for screen readers. Usually the title of its Panel. */
  name: string
  columns: readonly TableColumn<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string | number
}) {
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
            <tr key={rowKey(row)}>
              {columns.map((column, index) => {
                const note = column.note?.(row)
                const content = (
                  <>
                    {column.cell(row)}
                    {note !== undefined && note !== null && <div className="table__note">{note}</div>}
                  </>
                )
                return index === 0 ? (
                  <th key={column.head} scope="row" className={look(column)}>
                    <div className="table__name">{content}</div>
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

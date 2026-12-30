import type { ReactNode } from 'react'
import './Ledger.css'

/** Holds LedgerRows: a label on the left and an amount lined up on the right. */
export function Ledger({
  children,
  total,
}: {
  children: ReactNode
  /** The last row, on the raised color in bold: what the rows above add up to. */
  total?: { label: string; value: ReactNode }
}) {
  return (
    <dl className="ledger">
      {children}
      {total && (
        <div className="ledger__row ledger__row--total">
          <dt>{total.label}</dt>
          <dd>{total.value}</dd>
        </div>
      )}
    </dl>
  )
}

/** One label and amount. Left out while the value is empty. */
export function LedgerRow({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null
  return (
    <div className="ledger__row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

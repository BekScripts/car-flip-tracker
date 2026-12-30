import type { Loaded } from '../../api/data.ts'
import type { LoanDetail } from '../../api/loans.ts'
import { AlertRow } from '../../components/AlertRow.tsx'
import { ErrorState } from '../../components/States.tsx'
import { formatMoney } from '../../format/money.ts'
import { onWholeLoan } from './overdue.ts'

/**
 * Each overdue loan of a bought car, as on Home. The overdue amount is for the whole loan, so
 * with more cars it says so. When the loans cannot be loaded it says that, because nothing here
 * would read as nothing overdue.
 */
export function NeedsAttention({ loans }: { loans: Loaded<LoanDetail[]> }) {
  if (loans.error !== null) {
    return (
      <div className="section">
        <ErrorState
          title="Could not check for overdue payments"
          message={loans.error}
          onRetry={loans.reload}
        />
      </div>
    )
  }
  const overdue = (loans.data ?? []).filter((loan) => loan.overdue_cents > 0)
  if (overdue.length === 0) return null
  return (
    <section className="section" aria-labelledby="attention-title">
      <h2 id="attention-title">Needs attention</h2>
      {overdue.map((loan) => (
        <AlertRow
          key={loan.id}
          to={`/loans/${String(loan.id)}`}
          title="Overdue loan payment"
          detail={[loan.lender, onWholeLoan(loan)].filter(Boolean).join(' · ')}
          amount={formatMoney(loan.overdue_cents)}
        />
      ))}
    </section>
  )
}

import { Link } from 'wouter'
import { useLoad } from '../api/data.ts'
import { fetchLoans, type LoanList, type LoanSummary } from '../api/loans.ts'
import { ButtonLink } from '../components/Button.tsx'
import { Ledger, LedgerRow } from '../components/Ledger.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Stat, StatGroup } from '../components/Stat.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { carNames, ESTIMATES_NOTE, EXTRA_PAYMENTS_NOTE, inOrder } from '../domain/loans.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import { OverdueBand } from './OverdueBand.tsx'
import './loans.css'

/** What is owed and due over every loan, and each loan, overdue ones first. */
export default function LoansPage() {
  const loans = useLoad('loans', fetchLoans)
  return (
    <div className="loans">
      <PageHeader
        title="Loans"
        action={loans.data && loans.data.loans.length > 0 && <AddLoanLink />}
      />
      <LoadedState result={loans}>
        {(data) =>
          data.loans.length === 0 ? (
            <EmptyState title="No loans yet" action={<AddLoanLink />}>
              Add a loan, such as a floor plan, to see what you owe, what is due next and what each
              car’s loan costs.
            </EmptyState>
          ) : (
            <Overview list={data} />
          )
        }
      </LoadedState>
    </div>
  )
}

function AddLoanLink() {
  return (
    <ButtonLink to="/loans/new" icon="plus">
      Add loan
    </ButtonLink>
  )
}

function Overview({ list }: { list: LoanList }) {
  return (
    <>
      <StatGroup>
        <Stat label="Total owed" value={formatMoney(list.owed_cents)} note="To pay off today" />
        <Stat
          label="Due this month"
          value={formatMoney(list.due_this_month_cents)}
          note="Overdue included"
        />
      </StatGroup>
      {/* Two side by side from 900px, still in this order from left to right. */}
      <ul className="loan-panels" role="list">
        {inOrder(list.loans).map((loan) => (
          <li key={loan.id}>
            <LoanPanel loan={loan} />
          </li>
        ))}
      </ul>
      <p className="loan-note">{EXTRA_PAYMENTS_NOTE}</p>
      <p className="loan-note">{ESTIMATES_NOTE}</p>
    </>
  )
}

/**
 * One loan: the lender, its cars, and a ledger of where it stands. The lender is the one link, and
 * it covers the whole panel, so pressing anywhere on it opens the loan.
 */
function LoanPanel({ loan }: { loan: LoanSummary }) {
  const overdue = loan.overdue_cents > 0
  const paidOff = !overdue && !loan.next_due && loan.payoff_cents === 0
  return (
    <div className="loan-panel">
      <Link to={`/loans/${String(loan.id)}`} className="loan-panel__lender">
        {loan.lender}
      </Link>
      <p className="loan-panel__cars">{carNames(loan.cars)}</p>
      {paidOff ? (
        <p className="loan-panel__line loan-panel__line--status">Paid off</p>
      ) : (
        <>
          <Ledger>
            <LedgerRow label="Payoff today">{formatMoney(loan.payoff_cents)}</LedgerRow>
            {!overdue && loan.next_due && (
              <LedgerRow label={`Due ${formatDate(loan.next_due.date)}`}>
                {formatMoney(loan.next_due.amount_cents)}
              </LedgerRow>
            )}
          </Ledger>
          {!overdue && !loan.next_due && (
            <p className="loan-panel__line loan-panel__line--status">Nothing more due</p>
          )}
          <p className="loan-panel__line">{formatPercent(loan.progress_basis_points)} paid off</p>
        </>
      )}
      {overdue && <OverdueBand cents={loan.overdue_cents} />}
    </div>
  )
}

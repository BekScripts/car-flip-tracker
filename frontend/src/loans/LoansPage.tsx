import { useLoad } from '../api/data.ts'
import { fetchLoans, type LoanList, type LoanSummary } from '../api/loans.ts'
import { ButtonLink } from '../components/Button.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Stat, StatGroup } from '../components/Stat.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { carNames, ESTIMATES_NOTE, EXTRA_PAYMENTS_NOTE, inOrder } from '../domain/loans.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import './loans.css'

/** What is owed and due over every loan, and each loan, overdue ones first. */
export default function LoansPage() {
  const loans = useLoad('loans', fetchLoans)
  return (
    <>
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
    </>
  )
}

function AddLoanLink() {
  return <ButtonLink to="/loans/new">Add loan</ButtonLink>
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
      <List>
        {inOrder(list.loans).map((loan) => (
          <LoanRow key={loan.id} loan={loan} />
        ))}
      </List>
      <p className="loan-note">{EXTRA_PAYMENTS_NOTE}</p>
      <p className="loan-note">{ESTIMATES_NOTE}</p>
    </>
  )
}

function LoanRow({ loan }: { loan: LoanSummary }) {
  let status
  if (loan.overdue_cents > 0) {
    status = <span className="loan-overdue">Overdue {formatMoney(loan.overdue_cents)}</span>
  } else if (loan.next_due) {
    status = `${formatMoney(loan.next_due.amount_cents)} due ${formatDate(loan.next_due.date)}`
  } else {
    status = loan.payoff_cents === 0 ? 'Paid off' : 'Nothing more due'
  }
  return (
    <ListRow
      to={`/loans/${String(loan.id)}`}
      title={loan.lender}
      subtitle={carNames(loan.cars)}
      value={status}
      note={
        <span className="loan-progress">
          {formatPercent(loan.progress_basis_points)} paid off
        </span>
      }
    />
  )
}

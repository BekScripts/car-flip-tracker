import { useState } from 'react'
import { useLocation } from 'wouter'
import { save, useLoad, type Loaded } from '../api/data.ts'
import { deleteLoan, fetchLoan, type LoanDetail, type Payment } from '../api/loans.ts'
import { Button, ButtonLink } from '../components/Button.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { Day } from '../components/Details.tsx'
import { useFocusLater } from '../components/focus.ts'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Ledger, LedgerRow } from '../components/Ledger.tsx'
import { Stat, StatGroup } from '../components/Stat.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { carName } from '../domain/cars.ts'
import { ESTIMATES_NOTE, EXTRA_PAYMENTS_NOTE } from '../domain/loans.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import { OverdueBand } from './OverdueBand.tsx'
import { PaymentSheet } from './PaymentSheet.tsx'
import './loans.css'

/** One loan: what was agreed, what is paid and owed, each car's share and every payment. */
export default function LoanPage({ params }: { params: Record<string, string | undefined> }) {
  const id = params.id ?? ''
  const loan = useLoad(`loan ${id}`, (signal) => fetchLoan(id, signal))
  return (
    <div className="loan">
      <PageHeader
        title={loan.data?.lender ?? 'Loan'}
        back={{ to: '/loans', label: 'Loans' }}
        action={
          loan.data && (
            <ButtonLink to={`/loans/${id}/edit`} variant="secondary" icon="edit">
              Edit
            </ButtonLink>
          )
        }
      />
      <LoadedState result={loan}>{(data) => <Loan loan={data} loaded={loan} />}</LoadedState>
    </div>
  )
}

/**
 * One order for every width: payoff and balance, due, the loan, its cars, then the payments and
 * Delete loan. From 900px those last two are the right column, by CSS only, so turning a phone keeps
 * an open sheet, what was typed and the focus.
 */
function Loan({ loan, loaded }: { loan: LoanDetail; loaded: Loaded<LoanDetail> }) {
  // The id of the payment being edited, or 'new'.
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const close = () => {
    setOpen(null)
  }
  // A deleted payment's row goes, so the focus goes to Record payment.
  const [recordRef, focusRecord] = useFocusLater<HTMLButtonElement>()
  const money = (cents: number) => formatMoney(cents)
  return (
    <div className="loan__columns">
      <div className="loan__column">
        <StatGroup>
          <Stat label="Payoff today" value={money(loan.payoff_cents)} />
          <Stat
            label="Balance"
            value={money(loan.balance_cents)}
            note={`${formatPercent(loan.progress_basis_points)} paid off`}
          />
        </StatGroup>
        <section className="section" aria-labelledby="due-title">
          <h2 id="due-title">Due</h2>
          {loan.overdue_cents > 0 && <OverdueBand cents={loan.overdue_cents} announce />}
          <p className="loan-due">
            {loan.next_due ? (
              <>
                Next payment: {money(loan.next_due.amount_cents)} on{' '}
                <Day>{formatDate(loan.next_due.date)}</Day>
              </>
            ) : loan.payoff_cents === 0 ? (
              'Paid off. Nothing more is due.'
            ) : (
              'The last due date has passed.'
            )}
          </p>
          <p className="loan-note">{EXTRA_PAYMENTS_NOTE}</p>
          <Button
            ref={recordRef}
            onClick={() => {
              setOpen('new')
            }}
          >
            Record payment
          </Button>
        </section>
        <section className="section" aria-labelledby="terms-title">
          <h2 id="terms-title">Loan</h2>
          <Ledger>
            <LedgerRow label="Amount">{money(loan.principal_cents)}</LedgerRow>
            <LedgerRow label="Rate">{formatPercent(loan.apr_basis_points)} APR</LedgerRow>
            <LedgerRow label="Monthly payment">{money(loan.monthly_payment_cents)}</LedgerRow>
            <LedgerRow label="Term">{`${String(loan.term_months)} months`}</LedgerRow>
            <LedgerRow label="Started">{formatDate(loan.start_date)}</LedgerRow>
            <LedgerRow label="First due">{formatDate(loan.first_due_date)}</LedgerRow>
            <LedgerRow label="Lender fees">
              {loan.fees_cents > 0 ? money(loan.fees_cents) : null}
            </LedgerRow>
          </Ledger>
          {/* The parts add up to what was paid, so it is their total. */}
          <Ledger total={{ label: 'Paid so far', value: money(loan.paid_cents) }}>
            <LedgerRow label="To principal">{money(loan.paid_principal_cents)}</LedgerRow>
            <LedgerRow label="To interest">{money(loan.paid_interest_cents)}</LedgerRow>
            <LedgerRow label="Above payoff">
              {loan.paid_overpaid_cents > 0 ? money(loan.paid_overpaid_cents) : null}
            </LedgerRow>
          </Ledger>
          {loan.notes && (
            <Ledger>
              <LedgerRow label="Notes">
                <p className="loan-notes">{loan.notes}</p>
              </LedgerRow>
            </Ledger>
          )}
        </section>
        <section className="section" aria-labelledby="cars-title">
          <h2 id="cars-title">{loan.shares.length === 1 ? 'Car' : 'Cars'}</h2>
          <List>
            {loan.shares.map((share) => (
              <ListRow
                key={share.car.id}
                to={`/cars/${String(share.car.id)}`}
                title={carName(share.car)}
                subtitle={`${money(share.principal_cents)} of the loan, ${money(
                  share.balance_cents,
                )} left`}
                value={share.payoff_cents === 0 ? 'Paid off' : money(share.payoff_cents)}
                valueLabel={share.payoff_cents === 0 ? undefined : 'Payoff today'}
              />
            ))}
          </List>
        </section>
      </div>
      <div className="loan__column">
        <section className="section" aria-labelledby="payments-title">
          <h2 id="payments-title">Payments</h2>
          {loan.payments.length === 0 ? (
            <EmptyState title="No payments yet" />
          ) : (
            <List>
              {loan.payments.map((payment) => (
                <PaymentRow
                  key={payment.id}
                  loan={loan}
                  payment={payment}
                  onClick={() => {
                    setOpen(payment.id)
                  }}
                />
              ))}
            </List>
          )}
        </section>
        <p className="loan-note">{ESTIMATES_NOTE}</p>
        <DeleteLoan loan={loan} />
      </div>
      {open !== null && (
        <PaymentSheet
          loan={loaded}
          paymentId={open === 'new' ? undefined : open}
          onClose={close}
          onDeleted={() => {
            close()
            focusRecord()
          }}
        />
      )}
    </div>
  )
}

/** Delete the loan, after a warning that its payments go with it. */
function DeleteLoan({ loan }: { loan: LoanDetail }) {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [asking, setAsking] = useState(false)
  const count = loan.payments.length
  return (
    <section className="section">
      <Button
        variant="danger"
        onClick={() => {
          setAsking(true)
        }}
      >
        Delete loan
      </Button>
      {asking && (
        <ConfirmDialog
          title="Delete this loan?"
          confirmLabel="Delete loan"
          danger
          onCancel={() => {
            setAsking(false)
          }}
          onConfirm={async () => {
            await save(() => deleteLoan(loan.id))
            setAsking(false)
            navigate('/loans', { replace: true })
            showToast(`Deleted the loan from ${loan.lender}`)
          }}
        >
          <p>
            {count === 0
              ? 'It has no payments.'
              : `Its ${count === 1 ? 'payment goes' : `${String(count)} payments go`} with it, ${
                  loan.payments.some((payment) => payment.with_sale)
                    ? 'payoffs recorded with a sale included, '
                    : ''
                }and the cars’ results no longer count it.`}{' '}
            The cars stay. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}

function PaymentRow({
  loan,
  payment,
  onClick,
}: {
  loan: LoanDetail
  payment: Payment
  onClick: () => void
}) {
  const car = loan.shares.find((share) => share.car.id === payment.car_id)?.car
  const split = [
    `${formatMoney(payment.principal_cents)} principal`,
    `${formatMoney(payment.interest_cents)} interest`,
    ...(payment.overpaid_cents > 0 ? [`${formatMoney(payment.overpaid_cents)} above payoff`] : []),
  ].join(', ')
  return (
    <ListRow
      onClick={onClick}
      title={formatDate(payment.date)}
      subtitle={[car && `${carName(car)} only`, split].filter(Boolean).join(' · ')}
      value={formatMoney(payment.amount_cents)}
      note={payment.with_sale ? <span className="loan-tag">With sale</span> : undefined}
    />
  )
}

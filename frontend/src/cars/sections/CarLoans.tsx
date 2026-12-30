import { Link } from 'wouter'
import type { CarDetail } from '../../api/cars.ts'
import type { Loaded } from '../../api/data.ts'
import type { LoanDetail } from '../../api/loans.ts'
import { ButtonLink } from '../../components/Button.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Ledger, LedgerRow } from '../../components/Ledger.tsx'
import { LoadedState } from '../../components/States.tsx'
import { ESTIMATES_NOTE, interestPerDayCents } from '../../domain/loans.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { formatMoney } from '../../format/money.ts'
import { onWholeLoan } from './overdue.ts'

/**
 * The car's share of each of its loans, and what it costs a day. Only for bought cars. The loans
 * are the ones the page loads for its overdue check, not a second load.
 */
export function CarLoans({ car, loans }: { car: CarDetail; loans: Loaded<LoanDetail[]> }) {
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return (
    <section className="section" aria-labelledby="car-loans-title">
      <h2 id="car-loans-title">Loan</h2>
      <LoadedState result={loans}>
        {(list) =>
          list.length === 0 ? (
            <p className="loan-note">No loan on this car.</p>
          ) : (
            <>
              {list.map((loan) => (
                <SharePanel key={loan.id} loan={loan} carId={car.id} />
              ))}
              <p className="loan-note">{ESTIMATES_NOTE}</p>
            </>
          )
        }
      </LoadedState>
      <ButtonLink to={`/loans/new?car=${String(car.id)}`} variant="secondary" icon="plus">
        Add loan
      </ButtonLink>
    </section>
  )
}

/**
 * One loan: the lender, which opens it, and the car's share as a ledger. The overdue amount is for
 * the whole loan, so it stands apart from the share and says so when the loan has more cars.
 */
function SharePanel({ loan, carId }: { loan: LoanDetail; carId: number }) {
  const share = loan.shares.find((each) => each.car.id === carId)
  if (!share) return null
  const others = loan.shares.length - 1
  const shared = others > 0 ? `shared with ${String(others)} more` : null
  const whole = onWholeLoan(loan)
  return (
    <div className="car-loan">
      <Link to={`/loans/${String(loan.id)}`} className="car-loan__lender">
        {loan.lender}
      </Link>
      {shared && <p className="car-loan__share">This car’s share · {shared}</p>}
      <Ledger>
        {share.payoff_cents === 0 ? (
          <LedgerRow label="Payoff today">Paid off</LedgerRow>
        ) : (
          <>
            <LedgerRow label="Payoff today">{formatMoney(share.payoff_cents)}</LedgerRow>
            <LedgerRow label="Principal left">{formatMoney(share.balance_cents)}</LedgerRow>
            <LedgerRow label="Interest a day">
              {formatMoney(interestPerDayCents(share.balance_cents, loan.apr_basis_points))}
            </LedgerRow>
          </>
        )}
      </Ledger>
      {loan.overdue_cents > 0 && (
        <dl className="car-loan__overdue">
          <dt>
            <Icon name="warning" />
            {whole === null ? 'Overdue' : `Overdue ${whole}`}
          </dt>
          <dd>{formatMoney(loan.overdue_cents)}</dd>
        </dl>
      )}
    </div>
  )
}

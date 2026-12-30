import type { CarDetail } from '../../api/cars.ts'
import { useLoad } from '../../api/data.ts'
import { fetchCarLoans, type LoanDetail } from '../../api/loans.ts'
import { ButtonLink } from '../../components/Button.tsx'
import { List, ListRow } from '../../components/List.tsx'
import { LoadedState } from '../../components/States.tsx'
import { ESTIMATES_NOTE, interestPerDayCents } from '../../domain/loans.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { formatMoney } from '../../format/money.ts'

/** The car's share of each of its loans, and what it costs a day. Only for bought cars. */
export function CarLoans({ car }: { car: CarDetail }) {
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return <Loans carId={car.id} />
}

function Loans({ carId }: { carId: number }) {
  const loans = useLoad(`loans of car ${String(carId)}`, (signal) =>
    fetchCarLoans(carId, signal),
  )
  return (
    <section className="section" aria-labelledby="car-loans-title">
      <h2 id="car-loans-title">Loan</h2>
      <LoadedState result={loans}>
        {(list) =>
          list.length === 0 ? (
            <p className="loan-note">No loan on this car.</p>
          ) : (
            <>
              <List>
                {list.map((loan) => (
                  <ShareRow key={loan.id} loan={loan} carId={carId} />
                ))}
              </List>
              <p className="loan-note">{ESTIMATES_NOTE}</p>
            </>
          )
        }
      </LoadedState>
      <ButtonLink to={`/loans/new?car=${String(carId)}`} variant="secondary">
        Add loan
      </ButtonLink>
    </section>
  )
}

function ShareRow({ loan, carId }: { loan: LoanDetail; carId: number }) {
  const share = loan.shares.find((each) => each.car.id === carId)
  if (!share) return null
  const others = loan.shares.length - 1
  const of = others > 0 ? ` · shared with ${String(others)} more` : ''
  if (share.payoff_cents === 0) {
    return (
      <ListRow
        to={`/loans/${String(loan.id)}`}
        title={loan.lender}
        subtitle={`This car’s share is paid off${of}`}
        value="Paid off"
      />
    )
  }
  const perDay = interestPerDayCents(share.balance_cents, loan.apr_basis_points)
  return (
    <ListRow
      to={`/loans/${String(loan.id)}`}
      title={loan.lender}
      subtitle={`${formatMoney(perDay)} a day in interest · ${formatMoney(
        share.balance_cents,
      )} left${of}`}
      value={formatMoney(share.payoff_cents)}
      note={<span className="count">Payoff today</span>}
    />
  )
}

import { useState } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { save, useLoad } from '../../api/data.ts'
import { fetchCarLoans } from '../../api/loans.ts'
import { fetchResults, type Results } from '../../api/results.ts'
import { undoSale } from '../../api/sales.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Profit } from '../../components/Profit.tsx'
import { LoadedState } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import { payoffsText } from '../../domain/loans.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { COST_GROUPS } from '../../domain/results.ts'
import { formatDays } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'
import { formatPercent } from '../../format/percent.ts'
import { Fact, Facts } from '../Facts.tsx'
import { SaleSheet } from '../SaleSheet.tsx'

/** What a sold car earned, or what an unsold one has cost so far. Only for bought cars. */
export function CarResults({ car }: { car: CarDetail }) {
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return <LoadedResults car={car} />
}

function LoadedResults({ car }: { car: CarDetail }) {
  const results = useLoad(`results ${String(car.id)}`, (signal) => fetchResults(car.id, signal))
  const sold = car.stage === 'sold'
  return (
    <section className="section" aria-labelledby="results-title">
      <h2 id="results-title">{sold ? 'Result' : 'Cost so far'}</h2>
      <LoadedState result={results}>
        {(data) =>
          sold && data.profit_cents !== null ? (
            <SaleResult car={car} results={data} profitCents={data.profit_cents} />
          ) : (
            <Facts>
              <Fact label="Total cost so far">{formatMoney(data.total_cost_cents)}</Fact>
              <Fact label="Break-even price">{formatMoney(data.break_even_cents)}</Fact>
              <Fact label="Days held">{formatDays(data.days_held)}</Fact>
            </Facts>
          )
        }
      </LoadedState>
      {sold && <SaleActions car={car} />}
    </section>
  )
}

function SaleResult({
  car,
  results,
  profitCents,
}: {
  car: CarDetail
  results: Results
  profitCents: number
}) {
  const { return_basis_points: percent } = results
  return (
    <>
      <p className="result-headline">
        <span>{profitCents < 0 ? 'Loss' : 'Profit'}</span>
        <Profit cents={profitCents} />
      </p>
      <Facts>
        <Fact label="Sale price">
          {car.sale_price_cents !== null && formatMoney(car.sale_price_cents)}
        </Fact>
        {/* Groups without costs, such as loans before there are any, would only add noise. */}
        {results.cost_groups
          .filter(({ group, total_cents: cents }) => cents !== 0 || group === 'purchase')
          .map(({ group, total_cents: cents }) => (
            <Fact key={group} label={COST_GROUPS[group]}>
              {formatMoney(cents)}
            </Fact>
          ))}
        <Fact label="Total cost">{formatMoney(results.total_cost_cents)}</Fact>
        <Fact label="Return">{percent !== null && formatPercent(percent)}</Fact>
        <Fact label="Days held">{formatDays(results.days_held)}</Fact>
        <Fact label="Cash left">
          {results.cash_left_cents === null ? null : formatMoney(results.cash_left_cents)}
        </Fact>
      </Facts>
    </>
  )
}

/** Edit the sale, or undo it to move the car back to listed. */
function SaleActions({ car }: { car: CarDetail }) {
  const showToast = useToast()
  const [open, setOpen] = useState<'edit' | 'undo' | null>(null)
  const close = () => {
    setOpen(null)
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen('edit')
        }}
      >
        Edit sale
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen('undo')
        }}
      >
        Undo sale
      </Button>
      {open === 'edit' && <SaleSheet car={car} onClose={close} />}
      {open === 'undo' && (
        <ConfirmDialog
          title="Undo this sale?"
          confirmLabel="Undo sale"
          onCancel={close}
          onConfirm={async () => {
            const undone = await save(() => undoSale(car.id))
            close()
            const deleted = undone.deleted_payoffs
            showToast(
              deleted.length > 0
                ? `Sale undone. Deleted the loan payoff of ${payoffsText(deleted)}.`
                : 'Sale undone',
              { stays: deleted.length > 0 },
            )
          }}
        >
          <p>
            The car goes back to listed, and its sale price, date and buyer are cleared. Its
            expenses stay, selling fees included.
          </p>
          <PayoffsDeletedWithUndo carId={car.id} />
        </ConfirmDialog>
      )}
    </>
  )
}

/** The loan payoffs recorded with the sale, which undoing it deletes. */
function PayoffsDeletedWithUndo({ carId }: { carId: number }) {
  const loans = useLoad(`loans of car ${String(carId)}`, (signal) => fetchCarLoans(carId, signal))
  if (loans.error !== null) {
    return <p>Could not check for loan payoffs recorded with the sale. Undoing deletes them too.</p>
  }
  if (!loans.data || loans.loading) return <p>Checking for loan payoffs…</p>
  const payoffs = loans.data.flatMap((loan) =>
    loan.payments
      .filter((payment) => payment.with_sale && payment.car_id === carId)
      .map((payment) => ({
        loan_id: loan.id,
        lender: loan.lender,
        amount_cents: payment.amount_cents,
      })),
  )
  if (payoffs.length === 0) return null
  return (
    <p>
      The loan {payoffs.length === 1 ? 'payoff' : 'payoffs'} recorded with the sale{' '}
      {payoffs.length === 1 ? 'is' : 'are'} deleted too: {payoffsText(payoffs)}. The car’s share
      is owed again and gathers interest.
    </p>
  )
}

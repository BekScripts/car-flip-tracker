import { useState } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { save, useLoad, type Loaded } from '../../api/data.ts'
import { fetchCarLoans } from '../../api/loans.ts'
import { fetchResults, type Results } from '../../api/results.ts'
import { undoSale } from '../../api/sales.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Ledger, LedgerRow } from '../../components/Ledger.tsx'
import { LoadedState } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import { payoffsText } from '../../domain/loans.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { COST_GROUPS } from '../../domain/results.ts'
import { formatDays } from '../../format/date.ts'
import { formatMoney, formatProfit } from '../../format/money.ts'
import { formatPercent } from '../../format/percent.ts'
import { SaleSheet } from '../SaleSheet.tsx'

/** What a sold car earned, or what an unsold one has cost so far. Only for bought cars. */
export function CarResults({ car, loaded }: { car: CarDetail; loaded: Loaded<CarDetail> }) {
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return <LoadedResults car={car} loaded={loaded} />
}

function LoadedResults({ car, loaded }: { car: CarDetail; loaded: Loaded<CarDetail> }) {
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
            <>
              <Ledger
                total={{ label: 'Total cost so far', value: formatMoney(data.total_cost_cents) }}
              >
                <CostRows results={data} />
              </Ledger>
              <Ledger>
                <LedgerRow label="Break-even price">{formatMoney(data.break_even_cents)}</LedgerRow>
                <LedgerRow label="Days held">{formatDays(data.days_held)}</LedgerRow>
              </Ledger>
            </>
          )
        }
      </LoadedState>
      {sold && <SaleActions car={car} loaded={loaded} />}
    </section>
  )
}

/** The cost groups the API sends, in its order. Groups without costs would only add noise. */
function CostRows({ results }: { results: Results }) {
  return results.cost_groups
    .filter(({ group, total_cents: cents }) => cents !== 0 || group === 'purchase')
    .map(({ group, total_cents: cents }) => (
      <LedgerRow key={group} label={COST_GROUPS[group]}>
        {formatMoney(cents)}
      </LedgerRow>
    ))
}

/** "Profit" or "Loss" with the signed amount, large. The sale price stands apart from the costs. */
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
  const text = formatProfit(profitCents)
  const point = text.lastIndexOf('.')
  const kind = profitCents > 0 ? 'gain' : profitCents < 0 ? 'loss' : 'even'
  return (
    <>
      <div className="car-result">
        <p className={`car-result__figure car-result__figure--${kind}`}>
          <span className="car-result__word">{profitCents < 0 ? 'Loss' : 'Profit'}</span>
          <span className="car-result__amount">
            {text.slice(0, point)}
            <span className="car-result__cents">{text.slice(point)}</span>
          </span>
        </p>
        {percent !== null && (
          <p className="car-result__return">Return {formatPercent(percent)}</p>
        )}
      </div>
      {car.sale_price_cents !== null && (
        <Ledger>
          <LedgerRow label="Sale price">{formatMoney(car.sale_price_cents)}</LedgerRow>
        </Ledger>
      )}
      <Ledger total={{ label: 'Total cost', value: formatMoney(results.total_cost_cents) }}>
        <CostRows results={results} />
      </Ledger>
      <Ledger>
        <LedgerRow label="Days held">{formatDays(results.days_held)}</LedgerRow>
        <LedgerRow label="Cash left">
          {results.cash_left_cents === null ? null : formatMoney(results.cash_left_cents)}
        </LedgerRow>
      </Ledger>
    </>
  )
}

/** Edit the sale, or undo it to move the car back to listed. */
function SaleActions({ car, loaded }: { car: CarDetail; loaded: Loaded<CarDetail> }) {
  const showToast = useToast()
  const [open, setOpen] = useState<'edit' | 'undo' | null>(null)
  const close = () => {
    setOpen(null)
  }
  return (
    <div className="car-actions">
      <Button
        variant="secondary"
        icon="edit"
        onClick={() => {
          setOpen('edit')
        }}
      >
        Edit sale
      </Button>
      <Button
        variant="secondary"
        icon="undo"
        onClick={() => {
          setOpen('undo')
        }}
      >
        Undo sale
      </Button>
      {open === 'edit' && <SaleSheet loaded={loaded} onClose={close} />}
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
    </div>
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

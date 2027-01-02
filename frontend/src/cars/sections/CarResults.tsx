import type { CarDetail } from '../../api/cars.ts'
import type { Loaded } from '../../api/data.ts'
import type { Results } from '../../api/results.ts'
import { Ledger, LedgerRow } from '../../components/Ledger.tsx'
import { LoadedState } from '../../components/States.tsx'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { COST_GROUPS } from '../../domain/results.ts'
import { formatDays } from '../../format/date.ts'
import { formatMoney, formatProfit } from '../../format/money.ts'
import { formatPercent } from '../../format/percent.ts'

/** What a sold car earned, or what an unsold one has cost so far. Only for bought cars. */
export function CarResults({ car, results }: { car: CarDetail; results: Loaded<Results> }) {
  if (!PURCHASED_STAGES.includes(car.stage)) return null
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

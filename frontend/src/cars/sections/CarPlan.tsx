import type { ReactNode } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { fetchComparison, type Comparison, type GroupComparison } from '../../api/comparison.ts'
import { useLoad } from '../../api/data.ts'
import { useTryingAgain } from '../../components/focus.ts'
import { Ledger, LedgerRow } from '../../components/Ledger.tsx'
import { Profit } from '../../components/Profit.tsx'
import { ErrorState, LoadingState } from '../../components/States.tsx'
import { COST_GROUPS } from '../../domain/results.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { formatMoney, formatProfit } from '../../format/money.ts'
import './CarPlan.css'

/**
 * A bought car's saved estimates next to what happened: the profit, then each cost. Only figures
 * from the API, as they are. Only for bought cars, and left out without saved estimates.
 */
export function CarPlan({ car }: { car: CarDetail }) {
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return <LoadedPlan carId={car.id} />
}

function LoadedPlan({ carId }: { carId: number }) {
  const comparison = useLoad(`comparison ${String(carId)}`, (signal) =>
    fetchComparison(carId, signal),
  )
  const tryingAgain = useTryingAgain(comparison)
  // Nothing while it loads for the first time, as it may not be there at all. The last figures
  // stay while it loads again, after a save, but never beside an error.
  if (tryingAgain) {
    return (
      <PlanSection>
        <LoadingState />
      </PlanSection>
    )
  }
  if (comparison.error !== null) {
    return (
      <PlanSection>
        <ErrorState
          title="Could not compare with the plan"
          message={comparison.error}
          onRetry={comparison.reload}
        />
      </PlanSection>
    )
  }
  const data = comparison.data
  if (!data?.saved_estimates) return null
  const sold = data.sale_price_cents !== null
  const profit = sold ? saleRows(data) : profitRows(data)
  // A cost with neither an estimate nor an actual amount would only add noise.
  const groups = data.groups.filter(
    (group) => group.estimate_cents !== 0 || group.actual_cents !== 0,
  )
  if (profit === null && groups.length === 0) return null
  return (
    <PlanSection>
      {profit}
      {data.loan_cost_cents !== 0 && <p className="plan-note">The plan leaves out loan cost.</p>}
      {groups.length > 0 && (
        <ul className="plan-rows">
          {groups.map((group) => (
            <CostRow key={group.group} group={group} sold={sold} />
          ))}
        </ul>
      )}
    </PlanSection>
  )
}

function PlanSection({ children }: { children: ReactNode }) {
  return (
    <section className="section" aria-labelledby="plan-title">
      <h2 id="plan-title">Plan vs. actual</h2>
      {children}
    </section>
  )
}

/** While unsold: the profit expected now, and the one planned. Needs the expected sale price. */
function profitRows(comparison: Comparison) {
  const { expected_profit_cents: expected, planned_profit_cents: planned } = comparison
  if (expected === null || planned === null) return null
  return (
    <>
      <Ledger>
        <LedgerRow label={expected < 0 ? 'Expected loss' : 'Expected profit'}>
          <Profit cents={expected} />
        </LedgerRow>
        <LedgerRow label={planned < 0 ? 'Planned loss' : 'Planned profit'}>
          <Profit cents={planned} />
        </LedgerRow>
      </Ledger>
      <p className="plan-note">
        Expected profit uses the larger of estimate and actual for each cost, and the loan cost so
        far.
      </p>
    </>
  )
}

/** Once sold: the sale price and the profit next to the plan. Needs the expected sale price. */
function saleRows(comparison: Comparison) {
  const {
    expected_sale_price_cents: expected,
    sale_price_cents: price,
    sale_price_difference_cents: priceDifference,
    planned_profit_cents: planned,
    profit_cents: profit,
    profit_difference_cents: profitDifference,
  } = comparison
  if (expected === null || price === null || priceDifference === null) return null
  if (planned === null || profit === null || profitDifference === null) return null
  return (
    <ul className="plan-rows">
      <PlanRow
        name="Sale price"
        details={[`Expected ${formatMoney(expected)}`, `Sold for ${formatMoney(price)}`]}
      >
        {moreOrLess(priceDifference)}
      </PlanRow>
      <PlanRow
        name="Profit"
        details={[`Planned ${formatProfit(planned)}`, `Actual ${formatProfit(profit)}`]}
      >
        {moreOrLess(profitDifference)}
      </PlanRow>
    </ul>
  )
}

/** The words say which way, so the amount goes without its sign. */
function moreOrLess(difference: number) {
  if (difference === 0) return 'As planned'
  return `${formatMoney(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'}`
}

/**
 * Over is in the warning color, and the word says it too. While unsold, what is below the estimate
 * is "left": not spent yet, which is not a saving.
 */
function CostRow({ group, sold }: { group: GroupComparison; sold: boolean }) {
  const { estimate_cents: estimate, actual_cents: actual, difference_cents: difference } = group
  if (estimate === null || difference === null) return null
  return (
    <PlanRow
      name={COST_GROUPS[group.group]}
      details={[
        `Estimate ${formatMoney(estimate)}`,
        `${sold ? 'Actual' : 'So far'} ${formatMoney(actual)}`,
      ]}
    >
      {difference > 0 ? (
        <strong className="plan-row__over">{formatMoney(difference)} over</strong>
      ) : difference < 0 ? (
        `${formatMoney(-difference)} ${sold ? 'under' : 'left'}`
      ) : (
        'As planned'
      )}
    </PlanRow>
  )
}

/** The name with its two amounts under it, and how far off they are on the right. */
function PlanRow({
  name,
  details: [first, second],
  children,
}: {
  name: string
  details: [string, string]
  children: ReactNode
}) {
  return (
    <li className="plan-row">
      <span className="plan-row__what">
        <span className="plan-row__name">{name}</span>
        <span className="plan-row__details">
          <span className="plan-row__amounts">
            <span className="plan-row__amount">{first}</span>
            <span className="plan-row__amount">
              <span className="plan-row__dot"> · </span>
              {second}
            </span>
          </span>
        </span>
      </span>
      <span className="plan-row__difference">{children}</span>
    </li>
  )
}

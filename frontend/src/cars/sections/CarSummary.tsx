import type { CarDetail } from '../../api/cars.ts'
import { Day } from '../../components/Details.tsx'
import { StageBadge } from '../../components/StageBadge.tsx'
import { daysBetween, formatDate, formatDays, today } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'

/**
 * Under the title: the stage, how long the car has been in it, and the price that matters while
 * it waits for an answer. Paid and Sold for are in Cost so far and Result, and the other amounts
 * in Details, so none is on the page twice.
 */
export function CarSummary({ car }: { car: CarDetail }) {
  const price = stagePrice(car)
  const days = formatDays(daysBetween(car.stage_date, today()))
  return (
    <div className="car-summary">
      <p className="car-summary__stage">
        <StageBadge stage={car.stage} />
        <span>
          {days} in this stage, since <Day>{formatDate(car.stage_date)}</Day>
        </span>
      </p>
      {price && (
        <dl className="car-summary__price">
          <dt>{price.label}</dt>
          <dd>{formatMoney(price.cents)}</dd>
        </dl>
      )}
    </div>
  )
}

/** The price under the stage: Max bid while bidding, Asking once listed, Went for once lost. */
function stagePrice(car: CarDetail): { label: string; cents: number } | null {
  const price = (label: string, cents: number | null) => (cents === null ? null : { label, cents })
  switch (car.stage) {
    case 'bidding':
      return price('Max bid', car.max_bid_cents)
    case 'listed':
      return price('Asking', car.asking_price_cents)
    case 'lost':
      return price('Went for', car.lost_sold_for_cents)
    default:
      return null
  }
}

import type { Car } from '../api/cars.ts'
import { ListRow } from '../components/List.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import { carName, keyPrice } from '../domain/cars.ts'
import { daysBetween, formatDays } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import './cars.css'

/** A car in a List: its stage, how long it has been in it, and its key price. Opens the car. */
export function CarRow({ car, today: now }: { car: Car; today: string }) {
  const price = keyPrice(car)
  const days = formatDays(daysBetween(car.stage_date, now))
  return (
    <ListRow
      to={`/cars/${String(car.id)}`}
      title={carName(car)}
      subtitle={
        <span className="car-row__stage">
          <StageBadge stage={car.stage} />
          <span>{days} in this stage</span>
        </span>
      }
      value={
        price && (
          <>
            <span className="car-row__price-label">{price.label}</span> {formatMoney(price.cents)}
          </>
        )
      }
    />
  )
}

import type { Car } from '../api/cars.ts'
import { ListRow } from '../components/List.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import { carName, carTiming, keyPrice } from '../domain/cars.ts'
import { formatMoney } from '../format/money.ts'
import './cars.css'

/** A car in a List: its stage, when it did what, and its key price. Opens the car. */
export function CarRow({ car, today: now }: { car: Car; today: string }) {
  const price = keyPrice(car)
  return (
    <ListRow
      to={`/cars/${String(car.id)}`}
      title={carName(car)}
      subtitle={
        <span className="car-row__stage">
          <StageBadge stage={car.stage} />
          <span>{carTiming(car, now).short}</span>
        </span>
      }
      valueLabel={price?.label}
      value={price ? formatMoney(price.cents) : undefined}
    />
  )
}

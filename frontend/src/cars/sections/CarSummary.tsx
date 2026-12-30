import type { CarDetail } from '../../api/cars.ts'
import { StageBadge } from '../../components/StageBadge.tsx'
import { keyPrice, TITLE_TYPES } from '../../domain/cars.ts'
import { daysBetween, formatDate, formatDays, today } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'
import { Fact, Facts } from '../Facts.tsx'

/** The stage, how long the car has been in it, and the facts that matter most. */
export function CarSummary({ car }: { car: CarDetail }) {
  const price = keyPrice(car)
  const days = formatDays(daysBetween(car.stage_date, today()))
  return (
    <section className="section" aria-label="Summary">
      <p className="car-summary__stage">
        <StageBadge stage={car.stage} />
        <span>
          {days} in this stage, since {formatDate(car.stage_date)}
        </span>
      </p>
      <Facts>
        {price && <Fact label={price.label}>{formatMoney(price.cents)}</Fact>}
        <Fact label="VIN">{car.vin && <span className="vin">{car.vin}</span>}</Fact>
        <Fact label="Mileage">{car.mileage?.toLocaleString('en-US')}</Fact>
        <Fact label="Title">{car.title_type && TITLE_TYPES[car.title_type]}</Fact>
        <Fact label="Color">{car.color}</Fact>
        <Fact label="Location">{car.location}</Fact>
      </Facts>
    </section>
  )
}

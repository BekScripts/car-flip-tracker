import { Link } from 'wouter'
import type { InventoryCar } from '../api/inventory.ts'
import { Profit } from '../components/Profit.tsx'
import { StageMark } from '../components/StageMark.tsx'
import { carName } from '../domain/cars.ts'
import { formatMoney } from '../format/money.ts'
import { CarNext, CarTime } from './carNext.tsx'
import {
  canStillEarn,
  carAddress,
  listPrice,
  PROFIT_WORDS,
} from './inventoryWords.ts'
import { CarPicture } from './SmallPicture.tsx'
import './inventory.css'

/** A car in a List on a phone: the whole row is one link. The spaces are for screen readers. */
export function InventoryRow({
  car,
  today: now,
  pictures,
  round,
}: {
  car: InventoryCar
  today: string
  /** Whether there is room for a picture, because any car of the list has one. */
  pictures: boolean
  /** See SmallPicture. */
  round: unknown
}) {
  const price = listPrice(car)
  return (
    <li>
      <Link to={carAddress(car)} className="car-line">
        {pictures && <CarPicture photoId={car.photo_id} round={round} />}
        <span className="car-line__words">
          <span className="car-line__name">{carName(car)}</span>{' '}
          <span className="car-line__facts">
            <StageMark stage={car.stage} />{' '}
            <span>
              <CarTime car={car} today={now} />
            </span>
          </span>{' '}
          {(car.total_cost_cents !== null || price !== null) && (
            <span className="car-line__facts">
              {car.total_cost_cents !== null && <Amount label="Cost" cents={car.total_cost_cents} />}{' '}
              {price !== null &&
                ('missing' in price ? <span>{price.missing}</span> : <Amount {...price} />)}
            </span>
          )}{' '}
          <span className="car-line__end">
            <span>
              <CarNext car={car} today={now} />
            </span>{' '}
            <RowProfit car={car} />
          </span>
        </span>
      </Link>
    </li>
  )
}

function Amount({ label, cents }: { label: string; cents: number }) {
  return (
    <span>
      {label} <span className="car-line__amount">{formatMoney(cents)}</span>
    </span>
  )
}

/** The amount, and under it "profit at asking", or only "profit" or "loss" for a sold car. */
function RowProfit({ car }: { car: InventoryCar }) {
  if (car.profit_cents === null || car.profit_kind === null) {
    return canStillEarn(car) ? (
      <span className="car-line__profit car-line__note">Profit not known yet</span>
    ) : null
  }
  const words = [car.profit_cents < 0 ? 'loss' : 'profit', PROFIT_WORDS[car.profit_kind]]
  return (
    <span className="car-line__profit">
      <span className="car-line__amount">
        <Profit cents={car.profit_cents} />
      </span>{' '}
      <span className="car-line__note">{words.filter((word) => word !== null).join(' ')}</span>
    </span>
  )
}

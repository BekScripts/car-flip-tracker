import type { InventoryCar } from '../api/inventory.ts'
import { DataTable, type TableColumn } from '../components/DataTable.tsx'
import { Profit } from '../components/Profit.tsx'
import { StageMark } from '../components/StageMark.tsx'
import { carName } from '../domain/cars.ts'
import { formatMoney } from '../format/money.ts'
import { CarNext, CarTime } from './carNext.tsx'
import {
  canStillEarn,
  carAddress,
  listPrice,
  PROFIT_UNKNOWN,
  PROFIT_WORDS,
} from './inventoryWords.ts'
import { CarPicture } from './SmallPicture.tsx'
import './inventory.css'

const number = (n: number) => n.toLocaleString('en-US')

/**
 * A group of cars at a desk. The widths were measured with the longest words and amounts: seven
 * columns have room beside the side menu from 1,280px. Before that the days held go under the cost.
 */
export function InventoryTable({
  name,
  done,
  cars,
  today: now,
  wide,
  pictures,
  round,
}: {
  name: string
  /** Sold and lost: what happened, and no longer what is asked. */
  done: boolean
  cars: readonly InventoryCar[]
  today: string
  wide: boolean
  /** Whether there is room for a picture, because any car of the list has one. */
  pictures: boolean
  /** See SmallPicture. */
  round: unknown
}) {
  const columns: TableColumn<InventoryCar>[] = [
    {
      head: 'Car',
      cell: carName,
      note: ({ mileage }) =>
        mileage === null ? null : `${number(mileage)} ${mileage === 1 ? 'mile' : 'miles'}`,
    },
    {
      // "Sold Nov 18, 2026" under "Ended".
      head: done ? 'Ended' : 'Stage',
      cell: ({ stage }) => <StageMark stage={stage} />,
      note: (car) => <CarTime car={car} today={now} />,
    },
    {
      head: done ? 'Total cost' : 'Cost so far',
      amount: true,
      cell: ({ total_cost_cents: cost }) => cost !== null && formatMoney(cost),
      note: ({ days_held: days }) =>
        wide || days === null ? null : `${number(days)} ${days === 1 ? 'day' : 'days'} held`,
    },
    {
      head: done ? 'Sold for' : 'Asking',
      amount: true,
      cell: (car) => {
        const price = listPrice(car)
        if (price === null) return null
        return 'missing' in price ? (
          <span className="inventory__missing">{price.missing}</span>
        ) : (
          formatMoney(price.cents)
        )
      },
      // Where the heading does not say what the amount is.
      note: (car) => {
        const price = listPrice(car)
        if (price === null || 'missing' in price) return null
        return car.stage === 'bidding' || car.stage === 'lost' ? price.label.toLowerCase() : null
      },
    },
    {
      head: 'Profit',
      amount: true,
      cell: (car) => {
        if (car.profit_cents !== null) return <Profit cents={car.profit_cents} />
        return canStillEarn(car) && <span className="inventory__missing">{PROFIT_UNKNOWN}</span>
      },
      note: ({ profit_kind: kind }) => (kind === null ? null : PROFIT_WORDS[kind]),
    },
    { head: 'Next', cell: (car) => <CarNext car={car} today={now} /> },
  ]
  if (wide) {
    columns.splice(2, 0, {
      head: 'Days held',
      amount: true,
      cell: ({ days_held: days }) => days !== null && number(days),
    })
  }
  return (
    <div className={wide ? 'inventory' : 'inventory inventory--narrow'}>
      <DataTable
        name={name}
        columns={columns}
        rows={cars}
        rowKey={({ id }) => id}
        to={carAddress}
        picture={
          pictures ? (car) => <CarPicture photoId={car.photo_id} round={round} /> : undefined
        }
      />
    </div>
  )
}

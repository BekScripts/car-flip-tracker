import type { ReactNode } from 'react'
import type { InventoryAlert, InventoryCar } from '../api/inventory.ts'
import { Day } from '../components/Details.tsx'
import { carTiming } from '../domain/cars.ts'
import { nextStep } from '../domain/stages.ts'
import { daysBetween, formatDate, formatDays } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'

/** What a car waits for: its alert, in the warning color, or else the next step of its stage. */
export function CarNext({ car, today: now }: { car: InventoryCar; today: string }) {
  if (car.alert === null) return nextStep(car.stage)
  const { words, note } = alertWords(car.alert, now)
  return (
    <span className="car-next">
      <span className="car-next__alert">{words}</span>
      {note !== undefined && (
        <>
          {' '}
          <span className="car-next__note">{note}</span>
        </>
      )}
    </span>
  )
}

/**
 * The words of Home, shorter where the row says the rest. Facts only: see "Alerts" in
 * docs/domain.md.
 */
function alertWords(alert: InventoryAlert, now: string): { words: ReactNode; note?: string } {
  switch (alert.kind) {
    case 'loan_overdue':
      return { words: 'Overdue loan payment', note: onWholeLoan(alert.amount_cents) }
    case 'loan_due':
      return {
        words: <>Loan payment due {onDay(alert.date, now)}</>,
        note: onWholeLoan(alert.amount_cents),
      }
    case 'sold_loan_open':
      return {
        words: 'Loan not paid off',
        note: `${formatMoney(alert.amount_cents)} still owed for this car`,
      }
    case 'repairs_over':
      return {
        words: 'Repairs above the estimate',
        note: `Over by ${formatMoney(alert.amount_cents)}`,
      }
    case 'auction_soon':
      return { words: <>Auction {onDay(alert.date, now)}</> }
    case 'auction_passed':
      return {
        words: (
          <>
            Auction was <Day>{formatDate(alert.date)}</Day>
          </>
        ),
      }
    case 'pickup':
      return {
        words:
          alert.date < now ? (
            <>
              Pickup deadline was <Day>{formatDate(alert.date)}</Day>
            </>
          ) : (
            <>Pick up by {onDay(alert.date, now)}</>
          ),
      }
    case 'title':
      return { words: 'Title not ticked off' }
    case 'listed_long':
      return { words: `Listed for ${formatDays(daysBetween(alert.date, now))}` }
  }
}

/** The list does not say which cars share a loan, so the same amount can stand at two of them. */
const onWholeLoan = (cents: number) => `${formatMoney(cents)} for the whole loan`

/** "today", "tomorrow" or "Jan 5, 2027". */
function onDay(date: string, now: string): ReactNode {
  const days = daysBetween(now, date)
  if (days === 0) return 'today'
  return days === 1 ? 'tomorrow' : <Day>{formatDate(date)}</Day>
}

/** "Auction Jan 6, 2027", "48 days" in the stage, or the day the car was sold or lost. */
export function CarTime({ car, today: now }: { car: InventoryCar; today: string }) {
  if (car.stage === 'bidding' && car.auction_date !== null) {
    return (
      <>
        Auction <Day>{formatDate(car.auction_date)}</Day>
      </>
    )
  }
  const { short } = carTiming(car, now)
  return car.stage === 'sold' || car.stage === 'lost' ? <Day>{short}</Day> : short
}

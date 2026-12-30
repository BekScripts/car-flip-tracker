import type { Car, TitleType } from '../api/cars.ts'
import { daysBetween, formatDate, formatDays } from '../format/date.ts'

export const TITLE_TYPES: Record<TitleType, string> = {
  clean: 'Clean',
  rebuilt: 'Rebuilt',
  salvage: 'Salvage',
  other: 'Other',
}

/** "2018 Toyota Camry SE". */
export function carName(car: Pick<Car, 'year' | 'make' | 'model' | 'trim'>): string {
  return [car.year, car.make, car.model, car.trim].filter(Boolean).join(' ')
}

/** The price that matters most in the car's stage, if it is known. */
export function keyPrice(car: Car): { label: string; cents: number } | null {
  const price = (label: string, cents: number | null) => (cents === null ? null : { label, cents })
  switch (car.stage) {
    case 'bidding':
      return price('Max bid', car.max_bid_cents)
    case 'listed':
      return price('Asking', car.asking_price_cents) ?? price('Paid', car.purchase_price_cents)
    case 'sold':
      return price('Sold for', car.sale_price_cents)
    case 'lost':
      return price('Went for', car.lost_sold_for_cents)
    default:
      return price('Paid', car.purchase_price_cents)
  }
}

/**
 * When the car did what, for the cars list: `short` after the stage's name in a row, `long` in the
 * table's Timing column. "Auction Jan 6, 2027", "48 days in stage", "Sold Nov 18, 2026".
 */
export function carTiming(car: Car, today: string): { short: string; long: string } {
  const both = (text: string) => ({ short: text, long: text })
  const dated = (word: string, date: string) => {
    const shown = formatDate(date)
    return { short: shown, long: `${word} ${shown}` }
  }
  switch (car.stage) {
    case 'sold':
      // The database makes sure a sold car has its sale date.
      return dated('Sold', car.sale_date ?? car.stage_date)
    case 'lost':
      return dated('Lost', car.stage_date)
    default: {
      if (car.stage === 'bidding' && car.auction_date !== null) {
        return both(`Auction ${formatDate(car.auction_date)}`)
      }
      const days = formatDays(daysBetween(car.stage_date, today))
      return { short: days, long: `${days} in stage` }
    }
  }
}

/** Only an http or https address may become a link. Anything else is shown as text. */
export function isWebAddress(text: string): boolean {
  return /^https?:\/\//i.test(text)
}

/** Turn "85,000" into 85000. Anything else goes to the API as typed, which explains the problem. */
export function wholeNumber(text: string): number | string | null {
  const trimmed = text.trim().replaceAll(',', '')
  if (trimmed === '') return null
  return /^\d+$/.test(trimmed) ? Number(trimmed) : text
}

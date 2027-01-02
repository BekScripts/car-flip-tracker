import type { InventoryCar, ProfitKind } from '../api/inventory.ts'

/** A price of the list: an amount with its label, or the words that say that there is none. */
export type ListPrice = { label: string; cents: number } | { missing: string }

/** The max bid, the asking price, or what the car went for. Null when it is nothing to speak of. */
export function listPrice(car: InventoryCar): ListPrice | null {
  const price = (label: string, cents: number | null, missing?: string): ListPrice | null => {
    // 0 is an amount.
    if (cents !== null) return { label, cents }
    return missing === undefined ? null : { missing }
  }
  switch (car.stage) {
    case 'bidding':
      return price('Max bid', car.max_bid_cents, 'No max bid')
    case 'sold':
      return price('Sold for', car.sale_price_cents)
    case 'lost':
      return price('Went for', car.lost_sold_for_cents)
    case 'listed':
      return price('Asking', car.asking_price_cents, 'No asking price')
    default:
      return price('Asking', car.asking_price_cents)
  }
}

/** What a profit is, unless it was really made. */
export const PROFIT_WORDS: Record<ProfitKind, string | null> = {
  realized: null,
  at_asking: 'at asking',
  expected: 'expected',
  at_max_bid: 'at max bid',
}

/**
 * For a car that can still bring a profit. The API does not say why there is none: no estimates,
 * no expected sale price, or no max bid. The page of the car does.
 */
export const canStillEarn = ({ stage }: InventoryCar) => stage !== 'sold' && stage !== 'lost'
export const PROFIT_UNKNOWN = 'Not known yet'

export const carAddress = ({ id }: InventoryCar) => `/cars/${String(id)}`

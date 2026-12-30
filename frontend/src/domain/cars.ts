import type { Car, TitleType } from '../api/cars.ts'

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

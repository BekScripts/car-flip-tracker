import { ApiError, getJson, sendJson } from './client.ts'
import type { SaleAt, SaleFigures } from './sales.ts'

/** What a buyer offered for a car, with what a sale at the amount would bring today. */
export interface Offer {
  id: number
  amount_cents: number
  date: string
  buyer_name: string | null
  /** Stays as typed. */
  phone: string | null
  note: string | null
  /** The figures leave the car's loans open, as in SaleAt. All empty once the car is sold. */
  profit_cents: number | null
  return_basis_points: number | null
  cash_left_cents: number | null
  /** When the sale also pays off the loans. Empty when nothing is owed. */
  with_payoff: SaleFigures | null
}

export interface OfferList {
  /** Empty once the car is sold. */
  break_even_cents: number | null
  /** The highest first, then the latest date, then the one added last. */
  offers: Offer[]
}

/** Replaces every field. Text stays as typed: the API trims it and blank means none. */
export interface OfferInput {
  amount_cents: number | null
  /** Today when left out. */
  date: string | null
  buyer_name: string | null
  phone: string | null
  note: string | null
}

/** Only for a bought car. */
export const fetchOffers = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/offers`, signal)) as OfferList

/** Only while the car is not sold. */
export const createOffer = async (carId: number, offer: OfferInput) =>
  (await sendJson('POST', `/api/cars/${String(carId)}/offers`, offer)) as Offer

export const updateOffer = async (id: number, offer: OfferInput) =>
  (await sendJson('PUT', `/api/offers/${String(id)}`, offer)) as Offer

/** Answers with what was deleted. */
export const deleteOffer = async (id: number) =>
  (await sendJson('DELETE', `/api/offers/${String(id)}`)) as Offer

/**
 * What a sale at the price would bring today, without selling fees. The API picks today, as it
 * does for the offers. When the car has no such figures any more, such as one sold on another
 * device, why it has none.
 */
export const fetchSaleToday = async (
  carId: number,
  priceCents: number,
  signal: AbortSignal,
): Promise<SaleAt | { refusal: string }> => {
  const params = new URLSearchParams({ price_cents: String(priceCents) })
  try {
    return (await getJson(
      `/api/cars/${String(carId)}/sale-at?${params.toString()}`,
      signal,
    )) as SaleAt
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return { refusal: error.message }
    throw error
  }
}

/** The offer as the API takes it, for example to add it back after deleting it. */
export function inputOf({ amount_cents, date, buyer_name, phone, note }: Offer): OfferInput {
  return { amount_cents, date, buyer_name, phone, note }
}

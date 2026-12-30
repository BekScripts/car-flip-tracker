import type { CarDetail } from './cars.ts'
import { sendJson } from './client.ts'

export interface SaleInput {
  /** Without sales tax and tag or title money collected for the state. */
  sale_price_cents: number | null
  /** Today when left out. */
  sale_date: string | null
  /** Stays as typed: the API trims it and blank means none. */
  buyer_name: string
}

export interface NewSale extends SaleInput {
  /** Saved as a selling fees expense, dated the sale date. */
  selling_fees_cents: number | null
}

/** Sell a bought car and move it to sold. */
export const recordSale = async (carId: number, sale: NewSale) =>
  (await sendJson('POST', `/api/cars/${String(carId)}/sale`, sale)) as CarDetail

/** Change the price, date or buyer of a sold car. */
export const updateSale = async (carId: number, sale: SaleInput) =>
  (await sendJson('PATCH', `/api/cars/${String(carId)}/sale`, sale)) as CarDetail

/** Move a sold car back to listed. Its expenses stay, selling fees included. */
export const undoSale = async (carId: number) =>
  (await sendJson('DELETE', `/api/cars/${String(carId)}/sale`)) as CarDetail

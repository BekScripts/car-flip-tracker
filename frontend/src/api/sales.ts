import type { CarDetail } from './cars.ts'
import { getJson, sendJson } from './client.ts'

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
  /** Also pay off the car's share of each of its loans, dated the sale date. */
  pay_off_loans: boolean
}

export interface Payoff {
  loan_id: number
  lender: string
  amount_cents: number
}

/**
 * Paid toward the car after the date, that would be above the payoff amount once it is paid off
 * then. It would count as loan cost, so a sale dated too early would lower the profit.
 */
export interface LaterOverpaid {
  lender: string
  later_overpaid_cents: number
}

export interface PayoffOnDate extends Payoff, LaterOverpaid {}

export interface PayoffList {
  date: string
  /** One for each loan the car still owes on, the oldest loan first. */
  payoffs: PayoffOnDate[]
  total_cents: number
}

export interface DatedPayoff extends Payoff {
  date: string
}

export interface MovedPayoff extends LaterOverpaid {
  loan_id: number
  lender: string
  old_date: string
  old_amount_cents: number
  new_date: string
  new_amount_cents: number
}

/** What a new sale date did to the payoffs recorded with the sale. All empty without one. */
export interface UpdatedSale extends CarDetail {
  moved_payoffs: MovedPayoff[]
  /** No longer needed on the new date, because other payments paid the share off. */
  deleted_payoffs: DatedPayoff[]
  /** Left as they are, because the owner changed their date or amount. */
  kept_payoffs: DatedPayoff[]
}

export interface UndoneSale extends CarDetail {
  /** The payoffs recorded with the sale, deleted with it. */
  deleted_payoffs: Payoff[]
}

/** What pays off the car's loans on a date, as an estimate. */
export const fetchPayoffs = async (carId: number, date: string, signal: AbortSignal) =>
  (await getJson(
    `/api/cars/${String(carId)}/payoffs?${new URLSearchParams({ date }).toString()}`,
    signal,
  )) as PayoffList

/** What the results would say right after recording a sale. */
export interface SaleFigures {
  /** Below 0 is a loss. */
  profit_cents: number
  /** Profit / total cost: 1250 is 12.5%. Empty when the cost is 0. */
  return_basis_points: number | null
  cash_left_cents: number
}

/** The main figures leave the car's loans open: what is still owed comes off the cash left. */
export interface SaleAt extends SaleFigures {
  price_cents: number
  break_even_cents: number
  /** What pays off the car's loans on the sale date. */
  loan_payoff_cents: number
  /**
   * When the sale also pays off the loans. Empty when nothing is owed, or when a sale cannot pay
   * them off on that date: after today, or before one of them started.
   */
  with_payoff: SaleFigures | null
}

/** The sale as far as it changes the figures. */
export interface PlannedSale {
  price_cents: number
  date: string
  selling_fees_cents: number
}

/** What a sale would bring, for a car that is not sold yet. Nothing is saved. */
export const fetchSaleAt = async (carId: number, sale: PlannedSale, signal: AbortSignal) => {
  const params = new URLSearchParams({
    price_cents: String(sale.price_cents),
    date: sale.date,
    selling_fees_cents: String(sale.selling_fees_cents),
  })
  return (await getJson(
    `/api/cars/${String(carId)}/sale-at?${params.toString()}`,
    signal,
  )) as SaleAt
}

/** Sell a bought car and move it to sold. */
export const recordSale = async (carId: number, sale: NewSale) =>
  (await sendJson('POST', `/api/cars/${String(carId)}/sale`, sale)) as CarDetail

/** Change the price, date or buyer of a sold car. A new date moves its payoffs. */
export const updateSale = async (carId: number, sale: SaleInput) =>
  (await sendJson('PATCH', `/api/cars/${String(carId)}/sale`, sale)) as UpdatedSale

/** Move a sold car back to listed. Its expenses stay, selling fees included. Its payoffs go. */
export const undoSale = async (carId: number) =>
  (await sendJson('DELETE', `/api/cars/${String(carId)}/sale`)) as UndoneSale

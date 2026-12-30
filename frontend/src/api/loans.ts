import type { Stage } from '../domain/stages.ts'
import { getJson, sendJson } from './client.ts'

/** A car in a loan, with enough to name it. */
export interface LoanCar {
  id: number
  year: number
  make: string
  model: string
  trim: string | null
  stage: Stage
}

export interface Due {
  date: string
  amount_cents: number
}

/** A loan as the list sends it. Every figure is worked out on today's date. */
export interface LoanSummary {
  id: number
  lender: string
  start_date: string
  principal_cents: number
  /** 7.25% is 725. */
  apr_basis_points: number
  term_months: number
  monthly_payment_cents: number
  first_due_date: string
  fees_cents: number
  notes: string | null
  created_at: string
  updated_at: string
  cars: LoanCar[]
  /** Paid so far, and how it was used. The three parts add up to it. */
  paid_cents: number
  paid_principal_cents: number
  paid_interest_cents: number
  paid_overpaid_cents: number
  /** The principal still owed. */
  balance_cents: number
  /** What it takes to pay off the whole loan today. */
  payoff_cents: number
  /** Empty once paid off, or when the last due date has passed. */
  next_due: Due | null
  overdue_cents: number
  /** The part of the principal paid off: 2500 is 25%. */
  progress_basis_points: number
}

/** One car's part of a loan, as if it were its own small loan. */
export interface Share {
  car: LoanCar
  principal_cents: number
  fees_cents: number
  /** The principal still owed. */
  balance_cents: number
  payoff_cents: number
  /** All interest counted up to today, paid or not. */
  interest_cents: number
  paid_cents: number
}

export interface Payment {
  id: number
  loan_id: number
  date: string
  amount_cents: number
  /** Set when the payment is for one car's share only. */
  car_id: number | null
  notes: string | null
  /** Paid off the car's share as part of recording its sale. Undoing the sale deletes it. */
  with_sale: boolean
  /** How it was used. These add up to the amount. */
  interest_cents: number
  principal_cents: number
  overpaid_cents: number
}

export interface LoanDetail extends LoanSummary {
  shares: Share[]
  /** Newest first. */
  payments: Payment[]
}

export interface LoanList {
  /** The newest loan first. */
  loans: LoanSummary[]
  /** The payoff amount of every loan today. */
  owed_cents: number
  /** What is overdue, plus the next payments that fall due this month. */
  due_this_month_cents: number
  interest_paid_this_year_cents: number
}

/**
 * What the API takes for a new loan or an edit. Send the APR or the monthly payment empty, and
 * it is worked out from the other.
 */
export interface LoanInput {
  lender: string
  start_date: string | null
  principal_cents: number | null
  apr_basis_points: number | null
  monthly_payment_cents: number | null
  term_months: number | string | null
  first_due_date: string | null
  fees_cents: number | null
  notes: string
  /** They must add up to the principal. */
  shares: { car_id: number | null; principal_cents: number | null }[]
}

export interface PaymentInput {
  date: string | null
  amount_cents: number | null
  /** For one car's share only. Null for the whole loan. */
  car_id: number | null
  /** Stays as typed: the API trims it and blank means none. */
  notes: string
}

export interface SavedPayment extends Payment {
  /** Set when the payment is above the payoff amount. It is saved anyway. */
  warning: string | null
}

export const fetchLoans = async (signal: AbortSignal) =>
  (await getJson('/api/loans', signal)) as LoanList

export const fetchLoan = async (id: string | number, signal: AbortSignal) =>
  (await getJson(`/api/loans/${String(id)}`, signal)) as LoanDetail

/** The loans with a share of the car, in full, the oldest first. */
export async function fetchCarLoans(carId: number, signal: AbortSignal): Promise<LoanDetail[]> {
  const { loans } = await fetchLoans(signal)
  const ofCar = loans.filter((loan) => loan.cars.some((car) => car.id === carId)).reverse()
  return Promise.all(ofCar.map((loan) => fetchLoan(loan.id, signal)))
}

export const createLoan = async (loan: LoanInput) =>
  (await sendJson('POST', '/api/loans', loan)) as LoanDetail

/** Change the terms or the cars. Payments stay, and every figure is worked out again. */
export const updateLoan = async (id: number, loan: LoanInput) =>
  (await sendJson('PATCH', `/api/loans/${String(id)}`, loan)) as LoanDetail

/** Delete the loan with its payments. The cars stay. */
export const deleteLoan = async (id: number) => {
  await sendJson('DELETE', `/api/loans/${String(id)}`)
}

export const createPayment = async (loanId: number, payment: PaymentInput) =>
  (await sendJson('POST', `/api/loans/${String(loanId)}/payments`, payment)) as SavedPayment

export const updatePayment = async (id: number, payment: PaymentInput) =>
  (await sendJson('PATCH', `/api/loan-payments/${String(id)}`, payment)) as SavedPayment

export const deletePayment = async (id: number) => {
  await sendJson('DELETE', `/api/loan-payments/${String(id)}`)
}

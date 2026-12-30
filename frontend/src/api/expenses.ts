import { getJson } from './client.ts'

export interface ExpenseList {
  /** Expenses minus refunds, only for the categories in use, in the order of docs/domain.md. */
  categories: { category: string; total_cents: number }[]
  spent_cents: number
  refunded_cents: number
  /** Spent minus refunded. */
  total_cents: number
}

export const fetchExpenses = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/expenses`, signal)) as ExpenseList

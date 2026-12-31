import type { ExpenseCategory } from '../domain/expenses.ts'
import { getJson, sendJson } from './client.ts'
import type { SavedFile } from './files.ts'

/** An expense or refund of a car. A refund's amount is positive too, and lowers the cost. */
export interface Expense {
  id: number
  car_id: number
  date: string
  category: ExpenseCategory
  description: string | null
  vendor: string | null
  amount_cents: number
  is_refund: boolean
  /** Its receipts, oldest first. */
  files: SavedFile[]
  created_at: string
  updated_at: string
}

export interface ExpenseList {
  /** Newest first. */
  expenses: Expense[]
  /** Expenses minus refunds, only for the categories in use, in the order of docs/domain.md. */
  categories: { category: ExpenseCategory; total_cents: number }[]
  spent_cents: number
  refunded_cents: number
  /** Spent minus refunded. */
  total_cents: number
  /** Whether the app takes files at all. */
  can_add_files: boolean
}

/** What was typed before, the most recently used first. */
export interface Suggestions {
  vendors: string[]
  descriptions: string[]
}

/** What the API takes for a new expense or an edit. Text stays as typed: blank means none. */
export interface ExpenseInput {
  date: string | null
  category: ExpenseCategory | null
  description: string | null
  vendor: string | null
  amount_cents: number | null
  is_refund: boolean
}

export const fetchExpenses = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/expenses`, signal)) as ExpenseList

export const fetchSuggestions = async (signal: AbortSignal) =>
  (await getJson('/api/expenses/suggestions', signal)) as Suggestions

export const createExpense = async (carId: number, expense: ExpenseInput) =>
  (await sendJson('POST', `/api/cars/${String(carId)}/expenses`, expense)) as Expense

export const updateExpense = async (id: number, expense: ExpenseInput) =>
  (await sendJson('PATCH', `/api/expenses/${String(id)}`, expense)) as Expense

/** One with files is only deleted with `withFiles`, so that they never go unseen. */
export const deleteExpense = async (id: number, { withFiles = false } = {}) => {
  await sendJson('DELETE', `/api/expenses/${String(id)}${withFiles ? '?with_files=true' : ''}`)
}

/** The expense as the API takes it, for example to add it back after deleting it. */
export function inputOf(expense: Expense): ExpenseInput {
  const { date, category, description, vendor, amount_cents, is_refund } = expense
  return { date, category, description, vendor, amount_cents, is_refund }
}

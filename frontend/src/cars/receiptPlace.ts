import type { Expense } from '../api/expenses.ts'
import type { Place } from '../files/uploads.ts'
import { countOf } from '../files/words.ts'

export const RECEIPTS = ['receipt', 'receipts'] as const

export const countReceipts = (count: number) => countOf(count, RECEIPTS)

/** Where the receipts of an expense are sent. The name is such as "$45.00 for parts". */
export const receiptsOf = ({ id, car_id: carId }: Expense, name: string): Place => ({
  address: receiptsAddress(id),
  carId,
  words: RECEIPTS,
  name,
  gone: 'The expense was deleted.',
  tryAgain: 'Open the expense to try again.',
})

export const receiptsAddress = (expenseId: number) => `/api/expenses/${String(expenseId)}/files`

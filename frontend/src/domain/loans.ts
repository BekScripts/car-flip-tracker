import type { LoanCar, LoanDetail, LoanSummary } from '../api/loans.ts'
import type { DatedPayoff, MovedPayoff, Payoff } from '../api/sales.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { carName } from './cars.ts'

/** Shown wherever loan figures are. See "Loans" in docs/domain.md. */
export const ESTIMATES_NOTE = 'These are estimates. The lender’s statement is the final word.'

/** Next to what is due, because the app counts extra payments this way. */
export const EXTRA_PAYMENTS_NOTE =
  'Payments above what was due count toward the next ones here. Not every lender does this.'

/**
 * The interest a principal gathers in a day, in whole cents, rounded half up: principal x APR /
 * 365. Only to show what a loan costs. The API does every figure that is stored.
 */
export function interestPerDayCents(principalCents: number, aprBasisPoints: number): number {
  const numerator = principalCents * aprBasisPoints
  const denominator = 10_000 * 365
  return Math.floor((2 * numerator + denominator) / (2 * denominator))
}

/** "2026-12-29" a number of months on: the same day, or the last day of a shorter month. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  const index = month - 1 + months
  const newYear = year + Math.floor(index / 12)
  const newMonth = (index % 12) + 1
  const lastDay = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(newYear)}-${pad(newMonth)}-${pad(Math.min(day, lastDay))}`
}

const ofLender = (payoff: { lender: string }) => `the ${payoff.lender} payoff`

const listed = (parts: string[]) =>
  parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`

/** "$5,091.00 to Westlake and $1,500.00 to Credit Union". */
export function payoffsText(payoffs: readonly Payoff[]): string {
  return listed(payoffs.map((payoff) => `${formatMoney(payoff.amount_cents)} to ${payoff.lender}`))
}

/** What a new sale date did to the payoffs recorded with the sale, in sentences. */
export function payoffChanges({
  moved,
  deleted,
  kept,
}: {
  moved: readonly MovedPayoff[]
  deleted: readonly DatedPayoff[]
  kept: readonly DatedPayoff[]
}): string {
  const sentences = [
    ...moved.map(
      (payoff) =>
        `Moved ${ofLender(payoff)} to ${formatDate(payoff.new_date)}: ${formatMoney(
          payoff.new_amount_cents,
        )}, was ${formatMoney(payoff.old_amount_cents)}.`,
    ),
    ...deleted.map(
      (payoff) =>
        `Deleted ${ofLender(payoff)} of ${formatMoney(payoff.amount_cents)}, because other ` +
        'payments paid it off.',
    ),
    ...kept.map(
      (payoff) =>
        `Left ${ofLender(payoff)} of ${formatMoney(payoff.amount_cents)} on ${formatDate(
          payoff.date,
        )} as you changed it.`,
    ),
  ]
  return sentences.join(' ')
}

/** Overdue first, then by the next due date, and the ones with nothing left last. */
export function inOrder(loans: readonly LoanSummary[]): LoanSummary[] {
  const rank = (loan: LoanSummary) => {
    if (loan.overdue_cents > 0) return 0
    return loan.next_due ? 1 : 2
  }
  return [...loans].sort(
    (a, b) => rank(a) - rank(b) || (a.next_due?.date ?? '').localeCompare(b.next_due?.date ?? ''),
  )
}

export function carNames(cars: readonly LoanCar[]): string {
  return cars.map(carName).join(', ')
}

/** What is due now: the overdue amount, or else the next payment. */
export function dueNow(loan: LoanDetail): number | null {
  if (loan.overdue_cents > 0) return loan.overdue_cents
  return loan.next_due?.amount_cents ?? null
}

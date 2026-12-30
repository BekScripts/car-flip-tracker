import type { LoanDetail, LoanInput } from '../api/loans.ts'
import { wholeNumber } from '../domain/cars.ts'
import { addMonths } from '../domain/loans.ts'
import { today } from '../format/date.ts'

/** What is typed. Text stays as typed: the API trims it and blank means none. */
export interface LoanDraft extends Omit<LoanInput, 'term_months' | 'shares' | 'first_due_date'> {
  term_months: string
  /** Null follows the start date, a month later, until it is changed. */
  first_due_date: string | null
}

export interface ShareDraft {
  car_id: number | null
  principal_cents: number | null
}

/** The whole form: the loan, and its cars, one by default or split over more. */
export interface LoanFormState {
  draft: LoanDraft
  shares: ShareDraft[]
  split: boolean
}

/** A new loan, for the car it was added from if there is one. */
export function newLoan(carId: number | null): LoanFormState {
  return {
    draft: {
      lender: '',
      start_date: today(),
      principal_cents: null,
      apr_basis_points: null,
      monthly_payment_cents: null,
      term_months: '',
      first_due_date: null,
      fees_cents: null,
      notes: '',
    },
    shares: [{ car_id: carId, principal_cents: null }],
    split: false,
  }
}

/** A loan as it is, to edit. A loan with several cars opens split. */
export function loanFormOf(loan: LoanDetail): LoanFormState {
  return {
    draft: {
      lender: loan.lender,
      start_date: loan.start_date,
      principal_cents: loan.principal_cents,
      apr_basis_points: loan.apr_basis_points,
      monthly_payment_cents: loan.monthly_payment_cents,
      term_months: String(loan.term_months),
      first_due_date: loan.first_due_date,
      fees_cents: loan.fees_cents,
      notes: loan.notes ?? '',
    },
    shares: loan.shares.map((share) => ({
      car_id: share.car.id,
      principal_cents: share.principal_cents,
    })),
    split: loan.shares.length > 1,
  }
}

/** The first due date shown: as typed, or a month after the start. */
export function firstDueOf(draft: LoanDraft): string | null {
  return draft.first_due_date ?? (draft.start_date === null ? null : addMonths(draft.start_date, 1))
}

export function loanInputOf({ draft, shares, split }: LoanFormState): LoanInput {
  return {
    ...draft,
    first_due_date: firstDueOf(draft),
    term_months: wholeNumber(draft.term_months),
    fees_cents: draft.fees_cents ?? 0,
    shares: split
      ? shares
      : [{ car_id: shares[0]?.car_id ?? null, principal_cents: draft.principal_cents }],
  }
}

/**
 * What was changed that the monthly payment depends on, while the payment was left as it was:
 * "amount", "APR" or "term". Empty when the payment was changed or emptied too, or when the APR
 * was emptied, since then the APR is worked out from this payment.
 */
export function paymentLeftBehind(before: LoanDraft, now: LoanDraft): string[] {
  if (now.monthly_payment_cents === null) return []
  if (now.monthly_payment_cents !== before.monthly_payment_cents) return []
  if (now.apr_basis_points === null) return []
  const term = (draft: LoanDraft) => String(wholeNumber(draft.term_months))
  return [
    now.principal_cents !== before.principal_cents && 'amount',
    now.apr_basis_points !== before.apr_basis_points && 'APR',
    term(now) !== term(before) && 'term',
  ].filter((change): change is string => change !== false)
}


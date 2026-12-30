import type { OverheadCategory, Repeat } from '../domain/overhead.ts'
import { getJson, sendJson } from './client.ts'

export interface AmountChange {
  id: number
  starts_on: string
  amount_cents: number
}

/** A cost paid once on its date, or repeating from it. Dates are "2026-12-29". */
export interface Overhead {
  id: number
  date: string
  category: OverheadCategory
  description: string | null
  vendor: string | null
  /** A repeating cost's first amount. */
  amount_cents: number
  repeat: Repeat | null
  /** The last day it can repeat on. */
  end_date: string | null
  /** Oldest first. */
  amount_changes: AmountChange[]
  /** The amount of the last payment up to today, or the first amount before that. */
  amount_now_cents: number
  /** After today. Null once it has ended, and for a cost paid once on or before today. */
  next_date: string | null
  /** What is paid on the next date, after any amount change before it. */
  next_amount_cents: number | null
  created_at: string
  updated_at: string
}

/** One date a cost was paid on. A repeating cost has one for each date up to today. */
export interface OverheadPayment {
  overhead_id: number
  date: string
  category: OverheadCategory
  description: string | null
  vendor: string | null
  amount_cents: number
  repeat: Repeat | null
}

export interface OverheadYear {
  year: number
  total_cents: number
  /** January to December, all twelve. */
  months: { month: number; total_cents: number }[]
  /** Only the categories paid in this year, in the order of docs/domain.md. */
  categories: { category: OverheadCategory; total_cents: number }[]
  /** The latest first. */
  payments: OverheadPayment[]
}

/** What the API takes. Text stays as typed: the API trims it and blank means none. */
export interface OverheadInput {
  date: string | null
  category: OverheadCategory | null
  description: string
  vendor: string
  amount_cents: number | null
  repeat: Repeat | null
  end_date: string | null
  /** Later amounts of a repeating cost, such as when adding a deleted one back. */
  amount_changes?: { starts_on: string; amount_cents: number }[]
}

export const fetchOverhead = async (signal: AbortSignal) =>
  (await getJson('/api/overhead', signal)) as Overhead[]

/** This year in the app's timezone when the year is null. */
export const fetchOverheadYear = async (year: number | null, signal: AbortSignal) =>
  (await getJson(
    year === null ? '/api/overhead/year' : `/api/overhead/year?year=${String(year)}`,
    signal,
  )) as OverheadYear

export const createOverhead = async (input: OverheadInput) =>
  (await sendJson('POST', '/api/overhead', input)) as Overhead

/** Only the fields given change. Amount changes have their own calls. */
export const updateOverhead = async (
  id: number,
  input: Partial<Omit<OverheadInput, 'amount_changes'>>,
) =>
  (await sendJson('PATCH', `/api/overhead/${String(id)}`, input)) as Overhead

/** Answers with what was deleted at that moment, so Undo can add exactly that back. */
export const deleteOverhead = async (id: number) =>
  (await sendJson('DELETE', `/api/overhead/${String(id)}`)) as Overhead

/** A new amount from a date on. The payments before it keep theirs. */
export const changeOverheadAmount = async (
  id: number,
  change: { starts_on: string | null; amount_cents: number | null },
) => (await sendJson('POST', `/api/overhead/${String(id)}/amounts`, change)) as Overhead

export const deleteOverheadAmountChange = async (id: number, changeId: number) =>
  (await sendJson(
    'DELETE',
    `/api/overhead/${String(id)}/amounts/${String(changeId)}`,
  )) as Overhead

/** The overhead as the API takes it, for adding it back after deleting it. */
export function inputOf(overhead: Overhead): OverheadInput {
  return {
    date: overhead.date,
    category: overhead.category,
    description: overhead.description ?? '',
    vendor: overhead.vendor ?? '',
    amount_cents: overhead.amount_cents,
    repeat: overhead.repeat,
    end_date: overhead.end_date,
    amount_changes: overhead.amount_changes.map(({ starts_on, amount_cents }) => ({
      starts_on,
      amount_cents,
    })),
  }
}

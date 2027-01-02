import type { Car } from './cars.ts'
import { getJson } from './client.ts'

/** What the one profit figure of a car is. See "The list of cars" in docs/domain.md. */
export type ProfitKind = 'realized' | 'at_asking' | 'expected' | 'at_max_bid'

/** The most urgent alert about a car that is not snoozed. The one about the backup has no car. */
export type InventoryAlert =
  | {
      kind: 'auction_soon' | 'pickup' | 'auction_passed' | 'title' | 'listed_long'
      date: string
      amount_cents: null
    }
  /** The amount is for the whole loan, and the same for each car on it. */
  | { kind: 'loan_due'; date: string; amount_cents: number }
  | { kind: 'loan_overdue'; date: null; amount_cents: number }
  /** The amount is what this car still owes. */
  | { kind: 'sold_loan_open'; date: string; amount_cents: number }
  | { kind: 'repairs_over'; date: null; amount_cents: number }

/** A car of the list with its figures. The API works them all out. */
export interface InventoryCar extends Car {
  /** Both empty for a car in bidding or lost, because it was not bought. */
  total_cost_cents: number | null
  days_held: number | null
  /** Below 0 is a loss. Both empty when there is no such figure. */
  profit_cents: number | null
  profit_kind: ProfitKind | null
  alert: InventoryAlert | null
  /** Its first photo. */
  photo_id: number | null
}

/** The cars and the order of fetchCars. The search is the only filter that is sent. */
export const fetchInventory = async (search: string, signal: AbortSignal) =>
  (await getJson(
    search === ''
      ? '/api/inventory'
      : `/api/inventory?${new URLSearchParams({ q: search }).toString()}`,
    signal,
  )) as InventoryCar[]

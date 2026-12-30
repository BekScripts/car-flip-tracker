import type { CostGroup } from '../domain/results.ts'
import { getJson } from './client.ts'

/** What a bought car cost and what it earned, as the API works it out. */
export interface Results {
  total_cost_cents: number
  /** Every group, in a fixed order. They add up to the total cost. */
  cost_groups: { group: CostGroup; total_cents: number }[]
  break_even_cents: number
  /** To the sale date, or to today while unsold. */
  days_held: number
  /** Only once sold. Below 0 is a loss. */
  profit_cents: number | null
  /** Profit / total cost: 1250 is 12.5%. Empty while unsold or when the cost is 0. */
  return_basis_points: number | null
  /** Only while unsold: the owner's own cash in the car. */
  money_tied_up_cents: number | null
  /**
   * Only once sold: the sale price less the expenses and loan payments from the sale date on, and
   * what is still owed on the car's loans.
   */
  cash_left_cents: number | null
}

/** Only for cars from bought to sold. */
export const fetchResults = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/results`, signal)) as Results

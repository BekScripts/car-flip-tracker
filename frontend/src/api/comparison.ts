import type { CostGroup } from '../domain/results.ts'
import { getJson } from './client.ts'

/** One estimated cost group of a car: its saved estimate next to its actual cost so far. */
export interface GroupComparison {
  /** auction_fees, shipping, repairs, selling and other, in this order. */
  group: Exclude<CostGroup, 'purchase' | 'loan'>
  /** The three below are empty without saved estimates. */
  estimate_cents: number | null
  actual_cents: number
  /** Actual - estimate. Below 0 is under the estimate. */
  difference_cents: number | null
  /** The actual cost is above the estimate. The same amount is not over. */
  over: boolean | null
}

/** A bought car's saved estimates next to what happened, as the API works it out. */
export interface Comparison {
  /** False while the car has no saved estimates. Then nothing is compared. */
  saved_estimates: boolean
  groups: GroupComparison[]
  /** Actual amounts only. */
  purchase_price_cents: number
  loan_cost_cents: number
  /** Empty without saved estimates, or until it is known. */
  expected_sale_price_cents: number | null
  /** Only once sold. The difference is sale price - expected sale price. */
  sale_price_cents: number | null
  sale_price_difference_cents: number | null
  /** The expected profit at the price paid, without loan cost. Needs the expected sale price. */
  planned_profit_cents: number | null
  /** Only once sold. The difference is profit - planned profit. */
  profit_cents: number | null
  profit_difference_cents: number | null
  /** Only while unsold, and with an expected sale price. */
  expected_profit_cents: number | null
}

/** Only for cars from bought to sold. */
export const fetchComparison = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/comparison`, signal)) as Comparison

/** How far off the repair estimates were, over the sold cars, as the API works it out. */
export interface RepairsFigure {
  /** Both empty while fewer than 3 cars count. Actual - estimated repairs per car. */
  average_difference_cents: number | null
  /** The total difference / the total of the estimates: 1250 is 12.5%. */
  share_basis_points: number | null
  /** The sold cars with saved estimates whose repair estimate is above 0. */
  cars: number
}

export const fetchRepairsFigure = async (signal: AbortSignal) =>
  (await getJson('/api/comparison/repairs', signal)) as RepairsFigure

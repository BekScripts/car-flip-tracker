import type { Car } from './cars.ts'
import { getJson } from './client.ts'

/** How the business is doing. "This year" is the year in the app's timezone. */
export interface Summary {
  year: number
  /** The owner's own cash in the bought cars that are not sold yet. */
  money_tied_up_cents: number
  /** Of the cars sold this year. */
  profit_cents: number
  cars_sold: number
  /** Both null when no car was sold this year. */
  average_profit_cents: number | null
  average_days_held: number | null
  /** In the order of the stages. */
  in_progress: Car[]
  /** The last sold cars, of any year, the latest sale first. */
  recently_sold: { car: Car; profit_cents: number }[]
  has_cars: boolean
}

export const fetchSummary = async (signal: AbortSignal) =>
  (await getJson('/api/summary', signal)) as Summary

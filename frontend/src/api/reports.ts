import type { CostGroup } from '../domain/results.ts'
import { getJson } from './client.ts'

/** A year, all time, or null for this year in the app's timezone, which the API knows. */
export type ReportPeriod = number | 'all' | null

/** The cars sold of one make or auction source. */
export interface ReportGroup {
  /** Empty for the cars without an auction source. */
  name: string
  cars_sold: number
  profit_cents: number
  average_profit_cents: number | null
  /** The group's total profit / its total cost: 1250 is 12.5%. Empty when the cost is 0. */
  return_basis_points: number | null
  average_days_held: number | null
}

export interface ReportCar {
  id: number
  name: string
  sale_date: string
  total_cost_cents: number
  profit_cents: number
  return_basis_points: number | null
}

/** A month of the year, or a whole year of all time, when the month is empty. */
export interface ReportSpan {
  year: number
  month: number | null
  cars_sold: number
  /** Of the cars sold. */
  profit_cents: number
  overhead_cents: number
  /** Profit - overhead. */
  business_profit_cents: number
}

/** Every figure of the business for a year or all time. The rules are in docs/domain.md. */
export interface Report {
  /** Empty for all time. */
  year: number | null
  totals: {
    revenue_cents: number
    total_cost_cents: number
    profit_cents: number
    overhead_cents: number
    business_profit_cents: number
    cars_sold: number
    /** Empty without cars, as the average days. */
    average_profit_cents: number | null
    average_days_held: number | null
    /** Empty when the total cost is 0. */
    return_basis_points: number | null
  }
  /** The 12 months, or each year of all time, oldest first. Also those with nothing in them. */
  periods: ReportSpan[]
  /** The best profit first. */
  cars: ReportCar[]
  /** Most cars first, then by name. */
  makes: ReportGroup[]
  auction_sources: ReportGroup[]
  /** Every group, in a fixed order. They add up to the total cost. */
  cost_groups: { group: CostGroup; total_cents: number }[]
  bids: {
    won: number
    lost: number
    /** Empty without any. */
    win_rate_basis_points: number | null
    /** What lost cars went for minus the maximum bid, over the cars that have both. */
    average_above_max_bid_cents: number | null
    above_max_bid_cars: number
  }
  /** The years to choose from, oldest first. */
  years: number[]
}

export const fetchReport = async (period: ReportPeriod, signal: AbortSignal) => {
  let query = ''
  if (period === 'all') query = '?all_time=true'
  else if (period !== null) query = `?year=${String(period)}`
  return (await getJson(`/api/reports${query}`, signal)) as Report
}

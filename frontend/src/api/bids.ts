import { ApiError, getJson, sendJson } from './client.ts'

/** Exactly one of the two is set: an amount, or a percentage of the total cost. */
export interface Target {
  target_profit_cents: number | null
  /** Of the total cost: 2000 is 20%. */
  target_profit_basis_points: number | null
}

/** What new estimates start from. */
export interface BidDefaults extends Target {
  /** 12.5% of the bid is 1250. */
  auction_fee_basis_points: number
  auction_fee_fixed_cents: number
}

export interface Estimates extends BidDefaults {
  /** Without it there is no maximum bid. */
  expected_sale_price_cents: number | null
  repairs_cents: number
  shipping_cents: number
  selling_costs_cents: number
  other_costs_cents: number
}

/** What a bid would lead to, if the estimates hold. */
export interface AtBid {
  bid_cents: number
  auction_fees_cents: number
  total_cost_cents: number
  /** Below 0 is a loss. */
  profit_cents: number
  /** 1250 is 12.5%. Null when the total cost is 0. */
  return_basis_points: number | null
  meets_target: boolean
}

export interface MaxBid {
  /** Whole dollars, as cents. Null when there is no room for profit. */
  max_bid_cents: number | null
  room_for_profit: boolean
  at_max_bid: AtBid | null
}

export interface Calculation {
  /** Null until the expected sale price is known. */
  max_bid: MaxBid | null
  /** Null without a bid, or until the expected sale price is known. */
  at_bid: AtBid | null
}

export interface SavedEstimates extends Estimates {
  /** False while these are only the user's defaults, not saved for this car yet. */
  saved: boolean
  max_bid: MaxBid | null
}

export const fetchBidDefaults = async (signal: AbortSignal) =>
  (await getJson('/api/bid-defaults', signal)) as BidDefaults

export const saveBidDefaults = async (defaults: BidDefaults) =>
  (await sendJson('PUT', '/api/bid-defaults', defaults)) as BidDefaults

/** Nothing is saved. */
export const calculateBid = async (estimates: Estimates, bidCents: number | null) =>
  (await sendJson('POST', '/api/bid-calculation', {
    ...estimates,
    bid_cents: bidCents,
  })) as Calculation

export const fetchEstimates = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/bid-estimates`, signal)) as SavedEstimates

/**
 * What the saved estimates of a car lead to at a bid. Without their expected sale price there are no
 * figures, and then it says why.
 */
export const fetchAtBid = async (
  carId: number,
  bidCents: number,
  signal: AbortSignal,
): Promise<AtBid | { refusal: string }> => {
  try {
    return (await getJson(
      `/api/cars/${String(carId)}/bid-estimates/at?bid_cents=${String(bidCents)}`,
      signal,
    )) as AtBid
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return { refusal: error.message }
    throw error
  }
}

export const saveEstimates = async (carId: number, estimates: Estimates) =>
  (await sendJson('PUT', `/api/cars/${String(carId)}/bid-estimates`, estimates)) as SavedEstimates

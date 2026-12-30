import type { BidDefaults, Estimates } from '../api/bids.ts'

export type TargetKind = 'amount' | 'percent'

/** What is typed. An empty amount is null, and counts as none. An unreadable one counts as nothing
 * at all: see problems. */
export interface BidDraft {
  expected_sale_price_cents: number | null
  repairs_cents: number | null
  shipping_cents: number | null
  selling_costs_cents: number | null
  other_costs_cents: number | null
  auction_fee_basis_points: number | null
  auction_fee_fixed_cents: number | null
  target_kind: TargetKind
  /** Both are kept while switching between them, and only the chosen one is sent. */
  target_profit_cents: number | null
  target_profit_basis_points: number | null
  /** What to type instead, by field name, for the amounts that cannot be read. */
  problems: Readonly<Record<string, string>>
}

/**
 * The fields that cannot be read, without the target that is not chosen. Nothing is worked out or
 * saved while there are any, because counting them as 0 would give a wrong maximum.
 */
export function problemsOf(draft: BidDraft): Record<string, string> {
  const hidden =
    draft.target_kind === 'amount' ? 'target_profit_basis_points' : 'target_profit_cents'
  return Object.fromEntries(Object.entries(draft.problems).filter(([field]) => field !== hidden))
}

/** The draft for estimates or defaults as the API sends them. */
export function draftOf(from: BidDefaults & Partial<Estimates>): BidDraft {
  return {
    expected_sale_price_cents: from.expected_sale_price_cents ?? null,
    repairs_cents: from.repairs_cents ?? null,
    shipping_cents: from.shipping_cents ?? null,
    selling_costs_cents: from.selling_costs_cents ?? null,
    other_costs_cents: from.other_costs_cents ?? null,
    auction_fee_basis_points: from.auction_fee_basis_points,
    auction_fee_fixed_cents: from.auction_fee_fixed_cents,
    target_kind: from.target_profit_basis_points === null ? 'amount' : 'percent',
    target_profit_cents: from.target_profit_cents,
    target_profit_basis_points: from.target_profit_basis_points,
    problems: {},
  }
}

/** The fees and target as the API takes them. */
export function defaultsOf(draft: BidDraft): BidDefaults {
  const amount = draft.target_kind === 'amount'
  return {
    auction_fee_basis_points: draft.auction_fee_basis_points ?? 0,
    auction_fee_fixed_cents: draft.auction_fee_fixed_cents ?? 0,
    target_profit_cents: amount ? (draft.target_profit_cents ?? 0) : null,
    target_profit_basis_points: amount ? null : (draft.target_profit_basis_points ?? 0),
  }
}

/** The estimates as the API takes them. */
export function estimatesOf(draft: BidDraft): Estimates {
  return {
    ...defaultsOf(draft),
    expected_sale_price_cents: draft.expected_sale_price_cents,
    repairs_cents: draft.repairs_cents ?? 0,
    shipping_cents: draft.shipping_cents ?? 0,
    selling_costs_cents: draft.selling_costs_cents ?? 0,
    other_costs_cents: draft.other_costs_cents ?? 0,
  }
}

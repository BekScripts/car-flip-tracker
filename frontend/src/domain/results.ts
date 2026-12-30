/** The groups a car's total cost is split into, as the API sends them, in its order. */
export const COST_GROUPS = {
  purchase: 'Purchase price',
  auction_fees: 'Auction fees',
  shipping: 'Shipping',
  repairs: 'Repairs',
  selling: 'Selling',
  other: 'Other',
  loan: 'Loan cost',
} as const

export type CostGroup = keyof typeof COST_GROUPS

/**
 * Profit / total cost in basis points, rounded half up like the API: 1250 is 12.5%.
 * Null when the total cost is 0. Only for showing an estimate: the API does the final math.
 */
export function returnBasisPoints(profitCents: number, totalCostCents: number): number | null {
  if (totalCostCents === 0) return null
  const sign = Math.sign(profitCents) * Math.sign(totalCostCents)
  const numerator = Math.abs(profitCents) * 10_000
  const denominator = Math.abs(totalCostCents)
  // Whole numbers only, so no float rounding gets in: floor(n / d + 1/2).
  const rounded = Math.floor((2 * numerator + denominator) / (2 * denominator))
  return sign * rounded || 0
}

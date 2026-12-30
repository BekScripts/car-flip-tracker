/** The stages in docs/domain.md, in the order a car normally goes through them. */
export const STAGES = {
  bidding: 'Bidding',
  bought: 'Bought',
  shipping: 'Shipping',
  repair: 'Repair',
  listed: 'Listed',
  sold: 'Sold',
  lost: 'Lost',
} as const

export type Stage = keyof typeof STAGES

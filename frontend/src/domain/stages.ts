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

/** Between these stages a car can move forward, backward or skip stages. */
export const WORKING_STAGES = ['bought', 'shipping', 'repair', 'listed'] as const

/** Stages that need a purchase price and date. */
export const PURCHASED_STAGES: readonly Stage[] = [...WORKING_STAGES, 'sold']

/** Where a car may move to from a stage, as the API allows. A sale has its own steps. */
export function movesFrom(stage: Stage): Stage[] {
  switch (stage) {
    case 'bidding':
      return [...WORKING_STAGES, 'lost']
    case 'lost':
      return ['bidding']
    case 'sold':
      return []
    default:
      return WORKING_STAGES.filter((working) => working !== stage)
  }
}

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

/** The usual move from each stage: the main button on the car page. */
export const NEXT_MOVES: Partial<Record<Stage, { to: Stage; label: string }>> = {
  bidding: { to: 'bought', label: 'I won it' },
  bought: { to: 'shipping', label: 'It’s on its way' },
  shipping: { to: 'repair', label: 'It arrived' },
  repair: { to: 'listed', label: 'List it' },
  lost: { to: 'bidding', label: 'Bid on it again' },
}

/** The button that records a sale. A listed car waits for one, so it is its main button. */
export const SELL_LABEL = 'Mark as sold'

/** What the main button on the page of a car in progress says. Sold and lost cars have none. */
export function nextStep(stage: Stage): string | null {
  if (stage === 'sold' || stage === 'lost') return null
  return stage === 'listed' ? SELL_LABEL : (NEXT_MOVES[stage]?.label ?? null)
}

import type { CarDetail, StageChange } from '../api/cars.ts'
import { daysBetween } from '../format/date.ts'
import type { Stage } from './stages.ts'

/** The stages of a car that was bought, in the order it normally goes through them. */
const ROAD = ['bought', 'shipping', 'repair', 'listed', 'sold'] as const

export interface StageTime {
  stage: (typeof ROAD)[number]
  /** Skipped: the car went past it. Next: the usual stage after this one. */
  state: 'done' | 'skipped' | 'now' | 'next' | 'later'
  /** When the car first came into it since it was won, and for the current one this time. */
  date?: string
  /** How long it was in it, all its times together, and for the current one only this time. */
  days?: number
}

/** The days a car has been in its stage, or null when its date is after today. */
export function daysInStage(car: Pick<CarDetail, 'stage_date'>, today: string): number | null {
  const days = daysBetween(car.stage_date, today)
  return days < 0 ? null : days
}

/**
 * Where a car is on its way from bought to sold, and how long each stage took. Only since it was
 * last won: what happened before an undone win belongs to another try. Empty while bidding and for
 * a lost car.
 *
 * The changes count in the order they were recorded. By date, one that was dated back would come
 * before the one it followed. Days that would be below 0 are left out, never shown.
 */
export function stageSteps(
  car: Pick<CarDetail, 'stage' | 'stage_date' | 'stage_changes'>,
  today: string,
): StageTime[] {
  const now = (ROAD as readonly Stage[]).indexOf(car.stage)
  if (now === -1) return []
  const recorded = car.stage_changes.toSorted((a, b) => a.id - b.id)
  const bid = recorded.findLastIndex(({ stage }) => stage === 'bidding')
  const changes = recorded.slice(bid + 1)
  // Of a car that was added when it was bought already, nobody knows what came before.
  const known = bid !== -1 ? 0 : (ROAD as readonly Stage[]).indexOf(changes[0]?.stage ?? car.stage)

  return ROAD.map((stage, i) => {
    if (i === now + 1) return { stage, state: 'next' }
    if (i > now) return { stage, state: 'later' }
    if (i === now) {
      // A sale is a day, not a time.
      const days = stage === 'sold' ? null : daysInStage(car, today)
      return { stage, state: 'now', date: car.stage_date, ...(days !== null && { days }) }
    }
    const first = changes.find((change) => change.stage === stage)
    if (first === undefined) return { stage, state: i < known ? 'done' : 'skipped' }
    const days = daysOf(stage, changes)
    return { stage, state: 'done', date: first.date, ...(days !== null && { days }) }
  })
}

/** All the times in a stage that is over, or null when the dates of one of them make no sense. */
function daysOf(stage: Stage, changes: readonly StageChange[]): number | null {
  let total = 0
  for (const [i, change] of changes.entries()) {
    const next = changes[i + 1]
    if (change.stage !== stage || next === undefined) continue
    const days = daysBetween(change.date, next.date)
    if (days < 0) return null
    total += days
  }
  return total
}

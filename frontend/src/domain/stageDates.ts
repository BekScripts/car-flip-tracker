import type { Car } from '../api/cars.ts'
import { daysBetween, formatDays, formatShortDate } from '../format/date.ts'
import { WORKING_STAGES, type Stage } from './stages.ts'

/** The stages of a car in progress, in order. */
const IN_PROGRESS_STAGES = ['bidding', ...WORKING_STAGES] as const

export interface StageLine {
  stage: Stage
  count: number
  /** The one date or age that matters. Null without cars. */
  line: { words: string; date?: string } | null
}

/** For Home: how many cars are in each stage, and what matters most about them. */
export function stageLines(cars: readonly Car[], today: string): StageLine[] {
  return IN_PROGRESS_STAGES.map((stage) => {
    const here = cars.filter((car) => car.stage === stage)
    const line = here.length === 0 ? null : lineOf(stage, here, today)
    return { stage, count: here.length, line }
  })
}

function lineOf(stage: Stage, cars: Car[], today: string): StageLine['line'] {
  if (stage === 'bidding') {
    const auctions = known(cars.map((car) => car.auction_date))
    // The next one, or when all have passed the first of those, as in the alerts.
    const date = auctions.find((auction) => auction >= today) ?? auctions[0]
    if (date !== undefined) return dated('Auction', 'Auction', date, today)
  }
  if (stage === 'bought') {
    const [date] = known(cars.map((car) => car.pickup_deadline))
    if (date !== undefined) return dated('Pick up by', 'Pickup', date, today)
  }
  // The day it was listed stays when a sale is undone, as in "Listed for 61 days". The day it moved
  // to the stage does not.
  const [since] = known(
    cars.map((car) => (stage === 'listed' ? (car.listed_date ?? car.stage_date) : car.stage_date)),
  )
  if (since === undefined) return null
  const days = daysBetween(since, today)
  if (days < 1) return { words: 'Less than a day' }
  return { words: cars.length > 1 ? `Longest ${formatDays(days)}` : formatDays(days) }
}

/** The dates that are filled in, the earliest first. */
const known = (dates: (string | null)[]) => dates.filter((date) => date !== null).sort()

/** "Pick up by tomorrow", "Pick up by Jan 3", or once it has passed "Pickup was Dec 30". */
function dated(ahead: string, past: string, date: string, today: string) {
  const days = daysBetween(today, date)
  if (days === 0) return { words: `${ahead} today` }
  if (days === 1) return { words: `${ahead} tomorrow` }
  return { words: days < 0 ? `${past} was` : ahead, date: formatShortDate(date, today) }
}

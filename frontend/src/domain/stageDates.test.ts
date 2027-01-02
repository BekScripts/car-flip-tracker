import { describe, expect, it } from 'vitest'
import { makeCar } from '../testing.ts'
import { stageLines } from './stageDates.ts'

const TODAY = '2026-12-31'
type Fields = Partial<Parameters<typeof makeCar>[0]>

/** What the stage of these cars says. */
function lineOf(...cars: Fields[]) {
  const all = stageLines(cars.map((fields) => makeCar(fields)), TODAY)
  const line = all.find(({ stage }) => stage === (cars[0]?.stage ?? 'bidding'))?.line
  return line && [line.words, line.date].filter(Boolean).join(' ')
}

describe('stageLines', () => {
  it('has the five stages in order, with their counts, and no line without cars', () => {
    const cars = (['listed', 'repair', 'bidding', 'repair', 'sold', 'lost'] as const).map((stage) =>
      makeCar({ stage, stage_date: '2026-12-01', listed_date: null, auction_date: null }),
    )
    const lines = stageLines(cars, TODAY)
    expect(lines.map(({ stage, count }) => [stage, count])).toEqual([
      ['bidding', 1],
      ['bought', 0],
      ['shipping', 0],
      ['repair', 2],
      ['listed', 1],
    ])
    expect(lines.map(({ line }) => line === null)).toEqual([false, true, true, false, false])
  })

  const auction = (date: string | null): Fields => ({
    stage: 'bidding',
    stage_date: '2026-12-01',
    auction_date: date,
  })
  it.each([
    ['today', [auction('2027-01-04'), auction(TODAY)], 'Auction today'],
    ['tomorrow', [auction('2027-01-01')], 'Auction tomorrow'],
    [
      'the next one, not one that has passed',
      [auction('2026-12-20'), auction('2027-01-04')],
      'Auction Jan 4',
    ],
    ['in another year', [auction('2027-12-30')], 'Auction Dec 30, 2027'],
    [
      'all passed, the first of them',
      [auction('2026-12-28'), auction('2026-12-20')],
      'Auction was Dec 20',
    ],
    ['one without a date', [auction(null), auction('2027-01-04')], 'Auction Jan 4'],
    ['no date at all', [auction(null)], '30 days'],
  ])('bidding, %s', (_, cars, line) => {
    expect(lineOf(...cars)).toBe(line)
  })

  const pickup = (date: string | null, since = '2026-12-29'): Fields => ({
    stage: 'bought',
    stage_date: since,
    pickup_deadline: date,
  })
  it.each([
    ['today', [pickup(TODAY)], 'Pick up by today'],
    ['tomorrow', [pickup('2027-01-01')], 'Pick up by tomorrow'],
    [
      'the first one',
      [pickup('2027-01-09'), pickup(null), pickup('2027-01-03')],
      'Pick up by Jan 3',
    ],
    ['a past one first', [pickup('2027-01-03'), pickup('2026-12-30')], 'Pickup was Dec 30'],
    ['no deadline', [pickup(null), pickup(null, '2026-12-19')], 'Longest 12 days'],
  ])('bought, %s', (_, cars, line) => {
    expect(lineOf(...cars)).toBe(line)
  })

  // Only a bought car waits for its pickup, and only a bidding car for its auction.
  const repair = (since: string): Fields => ({
    stage: 'repair',
    stage_date: since,
    auction_date: '2027-01-01',
    pickup_deadline: '2027-01-01',
  })
  it.each([
    ['one car', [repair('2026-12-01')], '30 days'],
    ['since yesterday', [repair('2026-12-30')], '1 day'],
    ['since today', [repair(TODAY)], 'Less than a day'],
    ['two since today', [repair(TODAY), repair(TODAY)], 'Less than a day'],
    ['the longest of more', [repair(TODAY), repair('2026-12-01')], 'Longest 30 days'],
    // The phone can be a day behind the server.
    ['from tomorrow', [repair('2027-01-01')], 'Less than a day'],
  ])('repair, %s', (_, cars, line) => {
    expect(lineOf(...cars)).toBe(line)
  })

  it.each([
    // Undoing a sale is a new move to Listed today, but the car has been for sale all along.
    ['after an undone sale', TODAY, '2026-10-31', '61 days'],
    ['without a listed date', '2026-12-01', null, '30 days'],
  ])('listed, %s', (_, stageDate, listedDate, line) => {
    expect(lineOf({ stage: 'listed', stage_date: stageDate, listed_date: listedDate })).toBe(line)
  })
})

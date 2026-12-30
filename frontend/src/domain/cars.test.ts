import { describe, expect, it } from 'vitest'
import { makeCar } from '../testing.ts'
import { carTiming, keyPrice } from './cars.ts'
import { nextStep, STAGES, type Stage } from './stages.ts'

const TODAY = '2026-12-30'

describe('carTiming', () => {
  it.each<[string, Partial<Parameters<typeof makeCar>[0]>, string, string]>([
    [
      'bidding with an auction date',
      { stage: 'bidding', auction_date: '2027-01-06' },
      'Auction Jan 6, 2027',
      'Auction Jan 6, 2027',
    ],
    [
      'bidding without one',
      { stage: 'bidding', stage_date: '2026-11-12' },
      '48 days',
      '48 days in stage',
    ],
    ['bought', { stage: 'bought', stage_date: '2026-11-12' }, '48 days', '48 days in stage'],
    // Only a bidding car shows its auction date.
    [
      'shipping',
      { stage: 'shipping', stage_date: '2026-11-12', auction_date: '2026-11-01' },
      '48 days',
      '48 days in stage',
    ],
    ['repair', { stage: 'repair', stage_date: '2026-11-12' }, '48 days', '48 days in stage'],
    ['listed', { stage: 'listed', stage_date: '2026-11-12' }, '48 days', '48 days in stage'],
    [
      'sold, on its sale date',
      { stage: 'sold', stage_date: '2026-11-20', sale_date: '2026-11-18' },
      'Nov 18, 2026',
      'Sold Nov 18, 2026',
    ],
    [
      'lost, on its stage date',
      { stage: 'lost', stage_date: '2026-12-12', auction_date: '2026-12-10' },
      'Dec 12, 2026',
      'Lost Dec 12, 2026',
    ],
    [
      'in its stage since today',
      { stage: 'repair', stage_date: TODAY },
      'less than a day',
      'less than a day in stage',
    ],
    [
      'in its stage since yesterday',
      { stage: 'repair', stage_date: '2026-12-29' },
      '1 day',
      '1 day in stage',
    ],
  ])('says when a car %s did what', (_, fields, short, long) => {
    expect(carTiming(makeCar(fields), TODAY)).toEqual({ short, long })
  })
})

describe('keyPrice', () => {
  it('is none for a car without a price', () => {
    expect(keyPrice(makeCar({ stage: 'bidding', max_bid_cents: null }))).toBeNull()
  })
})

describe('nextStep', () => {
  it('is the main button on the car page, and none for sold and lost cars', () => {
    const steps = Object.fromEntries((Object.keys(STAGES) as Stage[]).map((s) => [s, nextStep(s)]))
    expect(steps).toEqual({
      bidding: 'I won it',
      bought: 'It’s on its way',
      shipping: 'It arrived',
      repair: 'List it',
      listed: 'Mark as sold',
      sold: null,
      lost: null,
    })
  })
})

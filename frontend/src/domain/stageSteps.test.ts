import { describe, expect, it } from 'vitest'
import type { StageChange } from '../api/cars.ts'
import { daysInStage, stageSteps } from './stageSteps.ts'
import type { Stage } from './stages.ts'

const TODAY = '2027-01-01'

/** A car with these changes, recorded in this order, and sent by date as the API does. */
function carWith(...changes: [Stage, string][]) {
  const recorded: StageChange[] = changes.map(([stage, date], i) => ({ id: i + 1, stage, date }))
  const last = recorded.at(-1)
  if (last === undefined) throw new Error('A car always has a stage.')
  return {
    stage: last.stage,
    stage_date: last.date,
    stage_changes: recorded.toSorted((a, b) => a.date.localeCompare(b.date) || a.id - b.id),
  }
}

/** Each stage in short: "bought done 2026-11-24 3". */
const steps = (...changes: [Stage, string][]) =>
  stageSteps(carWith(...changes), TODAY).map(({ stage, state, date, days }) =>
    [stage, state, date, days].filter((part) => part !== undefined).join(' '),
  )

describe('the stages of a car', () => {
  it('counts the days between the changes, and those of the current stage until today', () => {
    expect(
      steps(
        ['bidding', '2026-11-20'],
        ['bought', '2026-11-24'],
        ['shipping', '2026-11-27'],
        ['repair', '2026-12-02'],
      ),
    ).toEqual([
      'bought done 2026-11-24 3',
      'shipping done 2026-11-27 5',
      'repair now 2026-12-02 30',
      'listed next',
      'sold later',
    ])
  })

  it.each(['bidding', 'lost'] as const)('has none in %s', (stage) => {
    expect(steps(['bidding', '2026-12-01'], [stage, '2026-12-02'])).toEqual([])
  })

  it('has no days for the sale', () => {
    expect(steps(['bought', '2026-10-03'], ['listed', '2026-11-02'], ['sold', '2026-12-10'])).toEqual([
      'bought done 2026-10-03 30',
      'shipping skipped',
      'repair skipped',
      'listed done 2026-11-02 38',
      'sold now 2026-12-10',
    ])
  })

  it('says what was skipped by a win straight to listed', () => {
    expect(steps(['bidding', '2026-12-01'], ['listed', '2026-12-05'])).toEqual([
      'bought skipped',
      'shipping skipped',
      'repair skipped',
      'listed now 2026-12-05 27',
      'sold next',
    ])
  })

  it('claims nothing about the time before a car was added', () => {
    expect(steps(['shipping', '2026-12-01'], ['listed', '2026-12-11'])).toEqual([
      'bought done',
      'shipping done 2026-12-01 10',
      'repair skipped',
      'listed now 2026-12-11 21',
      'sold next',
    ])
    expect(steps(['repair', '2026-12-01']).slice(0, 3)).toEqual([
      'bought done',
      'shipping done',
      'repair now 2026-12-01 31',
    ])
  })

  it('goes by the order the changes were recorded in when one is dated back', () => {
    // By date the car would have been listed before its repair.
    expect(
      steps(['bought', '2026-11-20'], ['repair', '2026-12-10'], ['listed', '2026-12-05']),
    ).toEqual([
      'bought done 2026-11-20 20',
      'shipping skipped',
      // -5 days.
      'repair done 2026-12-10',
      'listed now 2026-12-05 27',
      'sold next',
    ])
  })

  it('leaves out the days of a stage when one of its times is below 0, not only that one', () => {
    expect(
      steps(
        ['repair', '2026-11-01'],
        ['listed', '2026-11-04'],
        ['repair', '2026-12-10'],
        ['listed', '2026-12-05'],
      )[2],
    ).toBe('repair done 2026-11-01')
  })

  it('goes by that order for two changes on one day too', () => {
    expect(
      steps(
        ['bidding', '2026-12-01'],
        ['bought', '2026-12-05'],
        ['shipping', '2026-12-05'],
        ['repair', '2026-12-05'],
      ).slice(0, 3),
    ).toEqual([
      'bought done 2026-12-05 0',
      'shipping done 2026-12-05 0',
      'repair now 2026-12-05 27',
    ])
  })

  it('adds up all the times in a stage that is over, and counts the current one from this time', () => {
    expect(
      steps(
        ['bought', '2026-11-01'],
        ['repair', '2026-11-03'],
        ['listed', '2026-11-10'],
        ['repair', '2026-11-20'],
        ['listed', '2026-12-22'],
      ),
    ).toEqual([
      'bought done 2026-11-01 2',
      'shipping skipped',
      'repair done 2026-11-03 39',
      'listed now 2026-12-22 10',
      'sold next',
    ])
  })

  it('leaves out the stages after the current one, also when the car was there before', () => {
    expect(
      steps(['bought', '2026-11-01'], ['listed', '2026-11-10'], ['shipping', '2026-12-30']),
    ).toEqual([
      'bought done 2026-11-01 9',
      'shipping now 2026-12-30 2',
      'repair next',
      'listed later',
      'sold later',
    ])
  })

  it('starts again with a car that is won again', () => {
    expect(
      steps(
        ['bidding', '2026-10-01'],
        ['bought', '2026-10-05'],
        ['repair', '2026-10-08'],
        ['bidding', '2026-11-01'],
        ['bought', '2026-12-01'],
        ['shipping', '2026-12-04'],
      ),
    ).toEqual([
      'bought done 2026-12-01 3',
      'shipping now 2026-12-04 28',
      'repair next',
      'listed later',
      'sold later',
    ])
  })

  it('is back in listed, from that day, when a sale is undone', () => {
    expect(
      steps(
        ['bought', '2026-10-03'],
        ['listed', '2026-11-02'],
        ['sold', '2026-12-10'],
        ['listed', '2026-12-30'],
      ).slice(3),
    ).toEqual(['listed now 2026-12-30 2', 'sold next'])
  })

  it('never shows days below 0 for the current stage', () => {
    const tomorrow = carWith(['bought', '2026-12-01'], ['shipping', '2027-01-02'])
    expect(daysInStage(tomorrow, TODAY)).toBeNull()
    expect(stageSteps(tomorrow, TODAY)[1]).toEqual({
      stage: 'shipping',
      state: 'now',
      date: '2027-01-02',
    })
    expect(daysInStage({ stage_date: TODAY }, TODAY)).toBe(0)
  })
})

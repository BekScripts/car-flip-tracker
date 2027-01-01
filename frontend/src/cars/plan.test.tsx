import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CarDetail } from '../api/cars.ts'
import type { Comparison, GroupComparison } from '../api/comparison.ts'
import App from '../App.tsx'
import { jsonResponse, makeCar, makeResults, stubApi } from '../testing.ts'
import planCss from './sections/CarPlan.css?raw'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

/** The true minus and the word joiner that keeps it with its amount, as formatMoney writes it. */
const MINUS = '\u2212\u2060'

const repairCar = makeCar({
  stage: 'repair',
  stage_date: '2026-11-12',
  purchase_price_cents: 900000,
  purchase_date: '2026-11-01',
})

const soldCar = makeCar({
  ...repairCar,
  stage: 'sold',
  sale_price_cents: 1250000,
  sale_date: '2026-12-01',
})

function cost(
  group: GroupComparison['group'],
  estimateCents: number,
  actualCents: number,
): GroupComparison {
  return {
    group,
    estimate_cents: estimateCents,
    actual_cents: actualCents,
    difference_cents: actualCents - estimateCents,
    over: actualCents > estimateCents,
  }
}

/** A comparison as the API sends it: an unsold car with saved estimates and an expected price. */
function makeComparison(fields: Partial<Comparison> = {}): Comparison {
  return {
    saved_estimates: true,
    groups: [
      cost('auction_fees', 50000, 62000),
      cost('shipping', 30000, 30000),
      cost('repairs', 150000, 40000),
      cost('selling', 0, 0),
      cost('other', 0, 0),
    ],
    purchase_price_cents: 900000,
    loan_cost_cents: 0,
    expected_sale_price_cents: 1200000,
    sale_price_cents: null,
    sale_price_difference_cents: null,
    planned_profit_cents: 25000,
    profit_cents: null,
    profit_difference_cents: null,
    expected_profit_cents: 13000,
    ...fields,
  }
}

/** A sold car's comparison: sold for $12,500.00 against $12,000.00 expected. */
function makeSoldComparison(fields: Partial<Comparison> = {}): Comparison {
  return makeComparison({
    sale_price_cents: 1250000,
    sale_price_difference_cents: 50000,
    profit_cents: 75000,
    profit_difference_cents: 50000,
    expected_profit_cents: null,
    ...fields,
  })
}

type Reply = () => Response | Promise<Response>

/** The car page with this comparison. Change the replies between steps. */
function openPlan(car: CarDetail = repairCar, comparison: Reply = reply(makeComparison())) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/cars/1': () => jsonResponse(200, car),
    'GET /api/cars/1/results': () =>
      jsonResponse(
        200,
        car.stage === 'sold'
          ? makeResults({ profit_cents: 75000, cash_left_cents: 0 })
          : makeResults(),
      ),
    'GET /api/cars/1/expenses': () =>
      jsonResponse(200, {
        expenses: [],
        categories: [],
        spent_cents: 0,
        refunded_cents: 0,
        total_cents: 0,
      }),
    'GET /api/loans': () =>
      jsonResponse(200, {
        loans: [],
        owed_cents: 0,
        due_this_month_cents: 0,
        interest_paid_this_year_cents: 0,
      }),
    'GET /api/cars/1/comparison': comparison,
    'GET /api/cars/1/offers': () => jsonResponse(200, { break_even_cents: null, offers: [] }),
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  return { replies, fetchMock }
}

const reply = (comparison: Comparison) => () => jsonResponse(200, comparison)

/** A reply that waits until it is let go, to see the page while it loads. */
function held(comparison: Comparison) {
  let release: (() => void) | undefined
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    reply: async () => {
      await ready
      return jsonResponse(200, comparison)
    },
    release: () => {
      release?.()
    },
  }
}

const plan = () => screen.getByRole('region', { name: 'Plan vs. actual' })

const there = (selector: string) =>
  waitFor(() => {
    expect(document.querySelector(selector)).not.toBeNull()
  })

/**
 * Waits for what the page waits for, one answer at a time: the login, the car, then its loans. The
 * parts of the page are in it but hidden until the loans have answered.
 */
const carShown = async () => {
  await there('nav[aria-label="Main"]')
  await there('.car__columns')
  await there('.car__columns:not([hidden])')
}

/** Searches by role only once the plan is there, as that search goes through the whole page. */
const findPlan = async () => {
  await carShown()
  await there('#plan-title')
  return screen.findByRole('region', { name: 'Plan vs. actual' })
}

/** Each ledger row of the section as "label: amount". */
const ledger = () =>
  [...plan().querySelectorAll('.ledger__row')].map((row) =>
    [...row.children].map((cell) => cell.textContent).join(': '),
  )

/** Each row of the section's lists as [name, what stands under it, how far off]. */
const rows = () =>
  within(plan())
    .queryAllByRole('listitem')
    .map((row) =>
      ['.plan-row__name', '.plan-row__details', '.plan-row__difference'].map(
        (part) => row.querySelector(part)?.textContent,
      ),
    )

const EXPECTED_NOTE =
  'Expected profit uses the larger of estimate and actual for each cost, and the loan cost so far.'

/** The first cost row of makeComparison. */
const FEES_OVER = ['Auction fees', 'Estimate $500.00 · So far $620.00', '$120.00 over']

const notes = () => [...plan().querySelectorAll('.plan-note')].map((note) => note.textContent)

/** The parts of each column, by their names. */
function columns() {
  const name = (part: Element) =>
    part.getAttribute('aria-label') ??
    document.getElementById(part.getAttribute('aria-labelledby') ?? '')?.textContent ??
    part.querySelector('button')?.textContent
  const parts = (selector: string) => [...document.querySelectorAll(selector)].map(name)
  return {
    left: parts('.car__column:first-child > section'),
    right: parts('.car__column:last-child > section'),
  }
}

/** Waits until every other part of the page has its answer. */
const settled = async () => {
  await carShown()
  expect(await screen.findByText('No expenses yet')).toBeDefined()
  expect(await screen.findByText('Total cost so far')).toBeDefined()
}

/** Waits until the comparison was asked, answered and drawn, to see that it shows nothing. */
const compared = async (fetchMock: ReturnType<typeof stubApi>) => {
  const answer = (): unknown => {
    const { calls, results } = fetchMock.mock
    return results[calls.findIndex(([path]) => path === '/api/cars/1/comparison')]?.value
  }
  await waitFor(() => {
    expect(answer()).toBeDefined()
  })
  await act(async () => {
    await answer()
  })
}

describe('plan vs. actual on the car page', () => {
  it('stands after Cost so far and before Expenses for an unsold car', async () => {
    openPlan()

    await findPlan()
    await waitFor(() => {
      expect(columns()).toEqual({
        left: ['Next step', 'Notes', 'Offers', 'Cost so far', 'Plan vs. actual', 'Expenses'],
        right: ['Loan', 'Paperwork', 'Progress', 'Details', 'Delete car'],
      })
    })
  })

  it('stands after Result and before Expenses for a sold car', async () => {
    openPlan(soldCar, reply(makeSoldComparison()))

    await findPlan()
    await waitFor(() => {
      expect(columns()).toEqual({
        left: ['Result', 'Notes', 'Plan vs. actual', 'Expenses'],
        right: ['Loan', 'Paperwork', 'Progress', 'Details', 'Delete car'],
      })
    })
  })

  it('leaves no dot at the end of a line when the two amounts wrap on a phone', async () => {
    openPlan()

    await findPlan()
    for (const row of within(plan()).getAllByRole('listitem')) {
      const [first, second] = row.querySelectorAll('.plan-row__amount')
      // The dot starts the second amount, so it goes to the next line with it, and is cut off there.
      expect(first?.textContent).not.toContain('·')
      expect(second?.firstElementChild?.className).toBe('plan-row__dot')
      expect(second?.firstElementChild?.textContent).toBe(' · ')
    }
    const rule = (selector: string) => {
      const start = planCss.indexOf(`${selector} {`)
      expect(start).not.toBe(-1)
      return planCss.slice(start, planCss.indexOf('}', start))
    }
    expect(rule('.plan-row__details')).toContain('overflow: hidden;')
    expect(rule('.plan-row__amounts')).toContain('margin-inline-start: -1.25em;')
    expect(rule('.plan-row__dot')).toContain('margin-inline-start: -1.25em;')
  })

  it('shows the profit first, then how far off each cost is while unsold', async () => {
    openPlan()

    await findPlan()
    expect(ledger()).toEqual(['Expected profit: +$130.00', 'Planned profit: +$250.00'])
    expect(notes()).toEqual([EXPECTED_NOTE])
    expect(rows()).toEqual([
      ['Auction fees', 'Estimate $500.00 · So far $620.00', '$120.00 over'],
      ['Shipping', 'Estimate $300.00 · So far $300.00', 'As planned'],
      ['Repairs', 'Estimate $1,500.00 · So far $400.00', '$1,100.00 left'],
    ])
    // Over says it in words, and the warning color repeats it.
    expect(within(plan()).getByText('$120.00 over').className).toBe('plan-row__over')
    expect(within(plan()).getByText('$1,100.00 left').className).not.toContain('over')
    expect(within(plan()).queryByRole('button')).toBeNull()
  })

  it('shows the sale price and the profit next to the plan once sold', async () => {
    openPlan(soldCar, reply(makeSoldComparison()))

    await findPlan()
    expect(plan().querySelector('.ledger')).toBeNull()
    expect(notes()).toEqual([])
    expect(rows()).toEqual([
      ['Sale price', 'Expected $12,000.00 · Sold for $12,500.00', '$500.00 more'],
      ['Profit', 'Planned +$250.00 · Actual +$750.00', '$500.00 more'],
      ['Auction fees', 'Estimate $500.00 · Actual $620.00', '$120.00 over'],
      ['Shipping', 'Estimate $300.00 · Actual $300.00', 'As planned'],
      ['Repairs', 'Estimate $1,500.00 · Actual $400.00', '$1,100.00 under'],
    ])
    expect(within(plan()).getByText('$120.00 over').className).toBe('plan-row__over')
  })

  it('says less for a car sold below its expected price at a loss', async () => {
    const car = makeCar({ ...soldCar, sale_price_cents: 1100000 })
    openPlan(
      car,
      reply(
        makeSoldComparison({
          sale_price_cents: 1100000,
          sale_price_difference_cents: -100000,
          profit_cents: -25000,
          profit_difference_cents: -50000,
        }),
      ),
    )

    await findPlan()
    expect(rows().slice(0, 2)).toEqual([
      ['Sale price', 'Expected $12,000.00 · Sold for $11,000.00', '$1,000.00 less'],
      ['Profit', `Planned +$250.00 · Actual ${MINUS}$250.00`, '$500.00 less'],
    ])
  })

  it('says As planned for a sale price and profit that match the plan', async () => {
    openPlan(
      soldCar,
      reply(
        makeSoldComparison({
          sale_price_cents: 1200000,
          sale_price_difference_cents: 0,
          planned_profit_cents: 0,
          profit_cents: 0,
          profit_difference_cents: 0,
        }),
      ),
    )

    await findPlan()
    expect(rows().slice(0, 2)).toEqual([
      ['Sale price', 'Expected $12,000.00 · Sold for $12,000.00', 'As planned'],
      ['Profit', 'Planned $0.00 · Actual $0.00', 'As planned'],
    ])
  })

  it('says loss below 0, and profit at $0.00', async () => {
    openPlan(
      repairCar,
      reply(makeComparison({ expected_profit_cents: -50000, planned_profit_cents: 0 })),
    )

    await findPlan()
    expect(ledger()).toEqual([`Expected loss: ${MINUS}$500.00`, 'Planned profit: $0.00'])
    expect(plan().querySelector('.profit--loss')?.textContent).toBe(`${MINUS}$500.00`)
  })

  it('says planned loss below 0', async () => {
    openPlan(
      repairCar,
      reply(makeComparison({ expected_profit_cents: 1234567, planned_profit_cents: -1 })),
    )

    await findPlan()
    expect(ledger()).toEqual(['Expected profit: +$12,345.67', `Planned loss: ${MINUS}$0.01`])
  })

  it('shows a refund that brings a cost below 0, and seven-digit amounts whole', async () => {
    openPlan(
      repairCar,
      reply(
        makeComparison({
          groups: [
            cost('auction_fees', 0, 0),
            cost('shipping', 0, -5000),
            cost('repairs', 999999999, 0),
            cost('selling', 0, 0),
            cost('other', 0, 999999999),
          ],
        }),
      ),
    )

    await findPlan()
    expect(rows()).toEqual([
      ['Shipping', `Estimate $0.00 · So far ${MINUS}$50.00`, '$50.00 left'],
      ['Repairs', 'Estimate $9,999,999.99 · So far $0.00', '$9,999,999.99 left'],
      ['Other', 'Estimate $0.00 · So far $9,999,999.99', '$9,999,999.99 over'],
    ])
  })

  it('leaves out a cost whose estimate and actual are both 0', async () => {
    openPlan()

    await findPlan()
    expect(rows().map(([name]) => name)).toEqual(['Auction fees', 'Shipping', 'Repairs'])
    expect(plan().textContent).not.toContain('Selling')
    expect(plan().textContent).not.toContain('Other')
  })

  it('says the plan leaves out loan cost only when there is one', async () => {
    openPlan(repairCar, reply(makeComparison({ loan_cost_cents: 4200 })))

    await findPlan()
    expect(notes()).toEqual([EXPECTED_NOTE, 'The plan leaves out loan cost.'])
    cleanup()

    openPlan(soldCar, reply(makeSoldComparison({ loan_cost_cents: 4200 })))
    await findPlan()
    expect(notes()).toEqual(['The plan leaves out loan cost.'])
  })

  it('shows only the costs without an expected sale price', async () => {
    const unknown = {
      expected_sale_price_cents: null,
      planned_profit_cents: null,
      expected_profit_cents: null,
    }
    openPlan(repairCar, reply(makeComparison(unknown)))

    await findPlan()
    expect(plan().querySelector('.ledger')).toBeNull()
    expect(notes()).toEqual([])
    expect(rows().map(([name]) => name)).toEqual(['Auction fees', 'Shipping', 'Repairs'])
    cleanup()

    openPlan(
      soldCar,
      reply(
        makeSoldComparison({
          ...unknown,
          sale_price_difference_cents: null,
          profit_difference_cents: null,
        }),
      ),
    )
    await findPlan()
    expect(rows().map(([name]) => name)).toEqual(['Auction fees', 'Shipping', 'Repairs'])
  })

  it('is not there without saved estimates', async () => {
    const noEstimates = makeComparison({
      saved_estimates: false,
      groups: makeComparison().groups.map((group) => ({
        ...group,
        estimate_cents: null,
        difference_cents: null,
        over: null,
      })),
      expected_sale_price_cents: null,
      planned_profit_cents: null,
      expected_profit_cents: null,
    })
    const { fetchMock } = openPlan(repairCar, reply(noEstimates))

    await settled()
    await compared(fetchMock)
    expect(screen.queryByRole('heading', { name: 'Plan vs. actual' })).toBeNull()
  })

  it('is not there when there is nothing to compare', async () => {
    const nothing = makeComparison({
      groups: makeComparison().groups.map((group) => cost(group.group, 0, 0)),
      loan_cost_cents: 4200,
      expected_sale_price_cents: null,
      planned_profit_cents: null,
      expected_profit_cents: null,
    })
    const { fetchMock } = openPlan(repairCar, reply(nothing))

    await settled()
    await compared(fetchMock)
    expect(screen.queryByRole('heading', { name: 'Plan vs. actual' })).toBeNull()
  })

  it.each([
    ['bidding', 'I won it'],
    ['lost', 'Bid on it again'],
  ] as const)('is not asked for a car in %s', async (stage, button) => {
    const { fetchMock } = openPlan(makeCar({ stage }))

    await carShown()
    expect(await screen.findByRole('button', { name: button })).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Plan vs. actual' })).toBeNull()
    const paths = fetchMock.mock.calls.map(([path]) => path)
    expect(paths).not.toContain('/api/cars/1/comparison')
  })

  it('is not there while it loads for the first time', async () => {
    const slow = held(makeComparison())
    openPlan(repairCar, slow.reply)

    await settled()
    expect(screen.queryByRole('heading', { name: 'Plan vs. actual' })).toBeNull()
    slow.release()
    expect(await findPlan()).toBeDefined()
  })

  it('says when it could not load, with Try again, while the other parts work', async () => {
    const { replies } = openPlan(repairCar, () =>
      jsonResponse(500, { detail: 'Internal Server Error' }),
    )

    await findPlan()
    expect(await screen.findByText('Could not compare with the plan')).toBeDefined()
    expect(plan().textContent).toContain('The server had a problem (HTTP 500).')
    expect(rows()).toEqual([])
    await settled()
    expect(screen.getByRole('button', { name: 'List it' })).toBeDefined()
    expect(screen.getByRole('region', { name: 'Cost so far' }).textContent).toContain(
      'Total cost so far$10,000.00',
    )

    replies['GET /api/cars/1/comparison'] = reply(makeComparison())
    fireEvent.click(within(plan()).getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(rows()).toHaveLength(3)
    })
    expect(screen.queryByText('Could not compare with the plan')).toBeNull()
  })

  it('says it loads while it tries again, then gives the focus to the new Try again or the plan', async () => {
    const { replies } = openPlan(repairCar, () => jsonResponse(500, {}))
    const first = await within(await findPlan()).findByRole('button', { name: 'Try again' })
    first.focus()

    fireEvent.click(first)
    expect(within(plan()).getByRole('status').textContent).toContain('Loading…')
    const again = await within(plan()).findByRole('button', { name: 'Try again' })
    expect(document.activeElement).toBe(again)

    replies['GET /api/cars/1/comparison'] = reply(makeComparison())
    fireEvent.click(again)
    await waitFor(() => {
      expect(rows()).toHaveLength(3)
    })
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Plan vs. actual' }))
  })

  it('keeps working when another part could not load', async () => {
    const { replies } = openPlan()
    replies['GET /api/cars/1/results'] = () => jsonResponse(500, {})

    await findPlan()
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Cost so far' }).textContent).toContain(
        'Could not load',
      )
    })
    expect(rows()).toHaveLength(3)
    expect(screen.queryByText('Could not compare with the plan')).toBeNull()
  })

  it('loads again after an expense is saved, keeping the last figures meanwhile', async () => {
    const { replies } = openPlan()
    replies['GET /api/expenses/suggestions'] = () =>
      jsonResponse(200, { vendors: [], descriptions: [] })

    await findPlan()
    await settled()
    expect(rows()[0]).toEqual(FEES_OVER)

    fireEvent.click(screen.getByRole('button', { name: 'Add expense' }))
    const sheet = screen.getByRole('dialog', { name: 'Add expense' })
    fireEvent.change(within(sheet).getByLabelText('Amount'), { target: { value: '30' } })
    fireEvent.change(within(sheet).getByLabelText('Category'), {
      target: { value: 'auction_fees' },
    })
    const later = held(
      makeComparison({
        groups: [
          cost('auction_fees', 50000, 65000),
          cost('shipping', 30000, 30000),
          cost('repairs', 150000, 40000),
          cost('selling', 0, 0),
          cost('other', 0, 0),
        ],
        expected_profit_cents: 10000,
      }),
    )
    replies['GET /api/cars/1/comparison'] = later.reply
    replies['POST /api/cars/1/expenses'] = () =>
      jsonResponse(201, {
        id: 1,
        car_id: 1,
        date: '2026-12-01',
        category: 'auction_fees',
        description: null,
        vendor: null,
        amount_cents: 3000,
        is_refund: false,
        created_at: '2026-12-01T15:00:00Z',
        updated_at: '2026-12-01T15:00:00Z',
      })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(rows()[0]).toEqual(FEES_OVER)
    later.release()
    await waitFor(() => {
      expect(rows()[0]).toEqual([
        'Auction fees',
        'Estimate $500.00 · So far $650.00',
        '$150.00 over',
      ])
    })
    expect(ledger()).toEqual(['Expected profit: +$100.00', 'Planned profit: +$250.00'])
  })
})

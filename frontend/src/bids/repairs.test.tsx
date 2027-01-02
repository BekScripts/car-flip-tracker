import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BidDefaults, Calculation, SavedEstimates } from '../api/bids.ts'
import type { RepairsFigure } from '../api/comparison.ts'
import App from '../App.tsx'
import { jsonResponse, makeCar, sentBody, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

type Reply = () => Response | Promise<Response>

const REPAIRS = 'GET /api/comparison/repairs'

const DEFAULTS: BidDefaults = {
  auction_fee_basis_points: 1_000,
  auction_fee_fixed_cents: 10_000,
  target_profit_cents: null,
  target_profit_basis_points: 2_500,
}

const CALCULATED: Calculation = {
  max_bid: {
    max_bid_cents: 654_500,
    room_for_profit: true,
    at_max_bid: {
      bid_cents: 654_500,
      auction_fees_cents: 75_450,
      total_cost_cents: 959_950,
      profit_cents: 240_050,
      return_basis_points: 2_501,
      meets_target: true,
    },
  },
  at_bid: null,
}

/** What the API works out at a bid of $6,000. */
const AT_BID: Calculation = {
  ...CALCULATED,
  at_bid: {
    bid_cents: 600_000,
    auction_fees_cents: 70_000,
    total_cost_cents: 900_000,
    profit_cents: 300_000,
    return_basis_points: 3_333,
    meets_target: true,
  },
}

const ESTIMATES = {
  expected_sale_price_cents: 1_200_000,
  repairs_cents: 150_000,
  shipping_cents: 50_000,
  selling_costs_cents: 20_000,
  other_costs_cents: 10_000,
  ...DEFAULTS,
}

const SAVED: SavedEstimates = { ...ESTIMATES, saved: true, max_bid: CALCULATED.max_bid }

const OVER = 'Over 4 sold cars, repairs cost $350.00 more per car than estimated (12.5% over).'

const figure = (average: number | null, share: number | null, cars = 4) => () =>
  jsonResponse(200, {
    average_difference_cents: average,
    share_basis_points: share,
    cars,
  } satisfies RepairsFigure)

const never = () => new Promise<Response>(() => undefined)

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

const repairsField = () => screen.getByRole('textbox', { name: 'Repairs' })
const maxBid = () => screen.getByRole('region', { name: 'Maximum bid' })
const repairsCalls = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls.filter(([path]) => path === '/api/comparison/repairs').length

/** The hint as the Repairs field is described to a screen reader, or '' without one. */
function hintOfRepairs(): string {
  const ids = repairsField().getAttribute('aria-describedby') ?? ''
  return ids
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
}

function openCalculator(repairs: Reply) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
    'POST /api/bid-calculation': () => jsonResponse(200, CALCULATED),
    [REPAIRS]: repairs,
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/bid')
  render(<App />)
  return { replies, fetchMock }
}

function openCar(repairs: Reply) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/cars/1': () => jsonResponse(200, makeCar()),
    'GET /api/cars/1/bid-estimates': () => jsonResponse(200, SAVED),
    'GET /api/cars/1/bid-estimates/at?bid_cents=600000': () => jsonResponse(200, AT_BID.at_bid),
    'POST /api/bid-calculation': () => jsonResponse(200, CALCULATED),
    [REPAIRS]: repairs,
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  return { replies, fetchMock }
}

function typeEstimates() {
  type('Expected sale price', '12,000')
  type('Repairs', '1,500')
  type('Shipping', '500')
  type('Selling costs', '200')
  type('Other costs', '100')
}

describe('how far off repair estimates were, beside the Repairs estimate', () => {
  it.each([
    ['above 0', figure(35_000, 1_250), OVER],
    [
      'below 0',
      figure(-12_000, -400),
      'Over 4 sold cars, repairs cost $120.00 less per car than estimated (4% under).',
    ],
    [
      'exactly 0',
      figure(0, 0),
      'Over 4 sold cars, repairs cost as much as estimated on average.',
    ],
    [
      'a percentage of 0, without the brackets',
      figure(100, 0, 40),
      'Over 40 sold cars, repairs cost $1.00 more per car than estimated.',
    ],
    [
      'a seven-digit amount',
      figure(123_456_789, 98_765),
      'Over 4 sold cars, repairs cost $1,234,567.89 more per car than estimated (987.65% over).',
    ],
    [
      'just 3 cars',
      figure(-5, -1, 3),
      'Over 3 sold cars, repairs cost $0.05 less per car than estimated (0.01% under).',
    ],
  ])('is the hint of the field when the average is %s', async (_, repairs, hint) => {
    openCalculator(repairs)

    await waitFor(() => {
      expect(hintOfRepairs()).toBe(hint)
    })
    expect(screen.getByRole('textbox', { name: 'Repairs', description: hint })).toBeDefined()
    expect(screen.getAllByText(hint)).toHaveLength(1)
  })

  it('is not there while fewer than 3 cars count', async () => {
    const { fetchMock } = openCalculator(figure(null, null, 2))

    await screen.findByLabelText('Repairs')
    await waitFor(() => {
      expect(repairsCalls(fetchMock)).toBe(1)
    })
    typeEstimates()
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
    expect(repairsField().getAttribute('aria-describedby')).toBeNull()
    expect(document.body.textContent).not.toContain('sold cars')
  })

  it('is on the page of a car in bidding too', async () => {
    openCar(figure(35_000, 1_250))

    const section = await screen.findByRole('region', { name: 'Bid' })
    expect(await within(section).findByText(OVER)).toBeDefined()
    expect(hintOfRepairs()).toBe(OVER)
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
  })

  it('is not asked for by the bidding defaults under More', async () => {
    const fetchMock = stubApi({
      'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
      'GET /api/health': () => jsonResponse(200, { status: 'ok', database: 'ok' }),
      'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
      [REPAIRS]: figure(35_000, 1_250),
    })
    window.history.replaceState(null, '', '/more')
    render(<App />)

    const section = await screen.findByRole('region', { name: 'Bidding' })
    await within(section).findByLabelText('Auction fee')
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([path]) => path === '/api/health')).toBe(true)
    })
    expect(within(section).queryByLabelText('Repairs')).toBeNull()
    expect(repairsCalls(fetchMock)).toBe(0)
    expect(document.body.textContent).not.toContain('sold cars')
  })
})

describe('the calculator never waits for it', () => {
  it('works while a slow answer is on its way, and shows the hint once it comes', async () => {
    let answer: (response: Response) => void = () => undefined
    openCalculator(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    )

    await screen.findByLabelText('Repairs')
    typeEstimates()
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
    expect(repairsField().getAttribute('aria-describedby')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    answer(figure(35_000, 1_250)())
    await waitFor(() => {
      expect(hintOfRepairs()).toBe(OVER)
    })
    expect(maxBid().textContent).toContain('$6,545')
  })

  it.each([
    ['a server error', () => jsonResponse(500, { detail: 'Fictional failure' })],
    ['no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('shows no hint and no error after %s', async (_, repairs) => {
    const { fetchMock } = openCalculator(repairs)

    await screen.findByLabelText('Repairs')
    await waitFor(() => {
      expect(repairsCalls(fetchMock)).toBe(1)
    })
    typeEstimates()
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
    expect(repairsField().getAttribute('aria-describedby')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Fictional failure|server|connection/)
  })

  it('keeps the hint while typing, and when loading it again fails', async () => {
    const { replies, fetchMock } = openCar(figure(35_000, 1_250))

    await waitFor(() => {
      expect(hintOfRepairs()).toBe(OVER)
    })
    type('Repairs', '2,000')
    type('Repairs', '2,500')
    expect(hintOfRepairs()).toBe(OVER)
    expect(repairsCalls(fetchMock)).toBe(1)

    // Saving loads everything on screen again, and this time the figure does not load.
    replies[REPAIRS] = () => jsonResponse(500, { detail: 'Fictional failure' })
    replies['PUT /api/cars/1/bid-estimates'] = () =>
      jsonResponse(200, { ...SAVED, repairs_cents: 250_000 })
    fireEvent.click(screen.getByRole('button', { name: 'Save estimates' }))

    expect(await screen.findByText('Saved the estimates')).toBeDefined()
    await waitFor(() => {
      expect(repairsCalls(fetchMock)).toBe(2)
    })
    await waitFor(() => {
      expect(screen.queryByText(/Fictional failure/)).toBeNull()
    })
    expect(hintOfRepairs()).toBe(OVER)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('it only informs', () => {
  /** Saves a car from the calculator, and gives what was shown and sent. */
  async function saveAsCar(repairs: Reply, hint: string) {
    const { replies, fetchMock } = openCalculator(repairs)
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, AT_BID)
    await screen.findByLabelText('Current bid')
    typeEstimates()
    type('Current bid', '6,000')
    const verdict = await screen.findByText('$545.00 below your max')
    await waitFor(() => {
      expect(hintOfRepairs()).toBe(hint)
    })
    const shown = {
      maxBid: maxBid().textContent,
      verdict: verdict.parentElement?.textContent,
      repairs: (repairsField() as HTMLInputElement).value,
    }

    const saved = makeCar({ max_bid_cents: 654_500 })
    replies['POST /api/cars'] = () => jsonResponse(201, saved)
    replies['PUT /api/cars/1/bid-estimates'] = () => jsonResponse(200, SAVED)
    replies['GET /api/cars/1'] = () => jsonResponse(200, saved)
    replies['GET /api/cars/1/bid-estimates'] = () => jsonResponse(200, SAVED)
    type('Year', '2018')
    type('Make', 'Toyota')
    type('Model', 'Camry')
    fireEvent.click(screen.getByRole('button', { name: 'Save as a car' }))
    await screen.findByRole('heading', { level: 1, name: '2018 Toyota Camry' })

    const sent = {
      calculations: fetchMock.mock.calls
        .filter(([path]) => path === '/api/bid-calculation')
        .map(([, init]) => init?.body),
      car: sentBody(fetchMock, 'POST /api/cars'),
      estimates: sentBody(fetchMock, 'PUT /api/cars/1/bid-estimates'),
    }
    cleanup()
    vi.unstubAllGlobals()
    return { shown, sent }
  }

  it('changes nothing about the maximum bid or what is saved', async () => {
    const withHint = await saveAsCar(figure(35_000, 1_250), OVER)
    const withoutHint = await saveAsCar(() => Promise.reject(new TypeError('Failed to fetch')), '')

    expect(withHint.shown).toEqual(withoutHint.shown)
    expect(withHint.sent).toEqual(withoutHint.sent)
    expect(withHint.sent.estimates).toEqual(ESTIMATES)
    expect(withHint.sent.car).toMatchObject({ max_bid_cents: 654_500 })
  })

  it('changes nothing about the estimates saved on a car', async () => {
    const saveEstimates = async (repairs: Reply, hint: boolean) => {
      const { replies, fetchMock } = openCar(repairs)
      await screen.findByRole('region', { name: 'Bid' })
      await waitFor(() => {
        expect(hintOfRepairs()).toBe(hint ? OVER : '')
      })
      await waitFor(() => {
        expect(maxBid().textContent).toContain('$6,545')
      })
      type('Repairs', '2,000')
      replies['PUT /api/cars/1/bid-estimates'] = () => jsonResponse(200, SAVED)
      fireEvent.click(screen.getByRole('button', { name: 'Save estimates' }))
      await screen.findByText('Saved the estimates')
      const sent = sentBody(fetchMock, 'PUT /api/cars/1/bid-estimates')
      cleanup()
      vi.unstubAllGlobals()
      return sent
    }

    const withHint = await saveEstimates(figure(35_000, 1_250), true)
    const withoutHint = await saveEstimates(never, false)

    expect(withHint).toEqual(withoutHint)
    expect(withHint).toEqual({ ...ESTIMATES, repairs_cents: 200_000 })
  })
})

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BidDefaults, Calculation, SavedEstimates } from '../api/bids.ts'
import type { CarDetail } from '../api/cars.ts'
import App from '../App.tsx'
import { jsonResponse, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const loggedIn = () => jsonResponse(200, { email: 'owner@example.com' })

const DEFAULTS: BidDefaults = {
  auction_fee_basis_points: 1_000,
  auction_fee_fixed_cents: 10_000,
  target_profit_cents: null,
  target_profit_basis_points: 2_500,
}

/** What the API worked out for the example in backend/tests/test_bids.py, at a bid of $6,546. */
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

const atBid = (bid: number, profit: number) => ({
  ...CALCULATED,
  at_bid: {
    bid_cents: bid,
    auction_fees_cents: 75_460,
    total_cost_cents: 960_060,
    profit_cents: profit,
    return_basis_points: 2_499,
    meets_target: profit >= 240_000,
  },
})

function makeCar(fields: Partial<CarDetail> = {}): CarDetail {
  return {
    id: 9,
    year: 2017,
    make: 'Honda',
    model: 'Civic',
    trim: null,
    vin: null,
    color: null,
    mileage: null,
    body_type: null,
    title_type: null,
    auction_source: null,
    lot_number: null,
    location: null,
    link: null,
    damage_notes: null,
    notes: null,
    stage: 'bidding',
    stage_date: '2026-12-29',
    auction_date: null,
    max_bid_cents: null,
    purchase_price_cents: null,
    purchase_date: null,
    asking_price_cents: null,
    listed_date: null,
    listed_where: null,
    sale_price_cents: null,
    sale_date: null,
    buyer_name: null,
    lost_sold_for_cents: null,
    created_at: '2026-12-29T15:00:00Z',
    updated_at: '2026-12-29T15:00:00Z',
    stage_changes: [{ id: 1, stage: 'bidding', date: '2026-12-29' }],
    ...fields,
  }
}

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

/** The JSON body of the last request like "POST /api/bid-calculation". */
function sentBody(fetchMock: ReturnType<typeof stubApi>, request: string): unknown {
  const [method, path] = request.split(' ')
  const call = fetchMock.mock.calls
    .filter(([callPath, init]) => callPath === path && (init?.method ?? 'GET') === method)
    .at(-1)
  return JSON.parse(call?.[1]?.body as string)
}

const maxBid = () => screen.getByRole('region', { name: 'Maximum bid' })

const ESTIMATES = {
  expected_sale_price_cents: 1_200_000,
  repairs_cents: 150_000,
  shipping_cents: 50_000,
  selling_costs_cents: 20_000,
  other_costs_cents: 10_000,
  ...DEFAULTS,
}

function typeEstimates() {
  type('Expected sale price', '12,000')
  type('Repairs', '1,500')
  type('Shipping', '500')
  type('Selling costs', '200')
  type('Other costs', '100')
}

describe('the bid calculator', () => {
  function openCalculator() {
    const replies: Record<string, () => Response> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
      'POST /api/bid-calculation': () => jsonResponse(200, { max_bid: null, at_bid: null }),
    }
    const fetchMock = stubApi(replies)
    window.history.replaceState(null, '', '/bid')
    render(<App />)
    return { replies, fetchMock }
  }

  it('shows the maximum bid the API works out, large and first', async () => {
    const { replies, fetchMock } = openCalculator()

    expect(await screen.findByText('Enter the expected sale price to see it.')).toBeDefined()
    expect(screen.getByLabelText('Auction fee')).toHaveProperty('value', '10.00')
    expect(screen.getByLabelText('Target profit')).toHaveProperty('value', '25.00')

    replies['POST /api/bid-calculation'] = () => jsonResponse(200, CALCULATED)
    typeEstimates()

    await waitFor(() => {
      expect(maxBid().textContent).toBe('Maximum bid$6,545Profit +$2,400.50, 25.01% of the cost')
    })
    // The estimates go to the API as typed. The screen does none of the math.
    expect(sentBody(fetchMock, 'POST /api/bid-calculation')).toEqual({
      ...ESTIMATES,
      bid_cents: null,
    })
  })

  it('says clearly when the current bid goes over the maximum', async () => {
    const { replies, fetchMock } = openCalculator()
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(654_500, 240_050))
    await screen.findByLabelText('Current bid')
    typeEstimates()
    type('Current bid', '6,545')

    expect((await screen.findByText(/At your max/)).textContent).toBe(
      '✓ At your max. Do not go higher.',
    )
    expect(screen.queryByRole('alert')).toBeNull()

    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(654_600, 239_940))
    type('Current bid', '6,546')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('✕ Over your max by $1.00. Stop.')
    expect(screen.getByText(/Expected profit at/).textContent).toContain(
      'Expected profit at $6,546.00: +$2,399.40 (24.99%)',
    )
    expect(sentBody(fetchMock, 'POST /api/bid-calculation')).toMatchObject({ bid_cents: 654_600 })
  })

  it('says when there is no room for profit', async () => {
    const { replies } = openCalculator()
    replies['POST /api/bid-calculation'] = () =>
      jsonResponse(200, {
        max_bid: { max_bid_cents: null, room_for_profit: false, at_max_bid: null },
        at_bid: { ...atBid(100, -10_000).at_bid, meets_target: false },
      })
    await screen.findByLabelText('Current bid')
    type('Expected sale price', '3,000')
    type('Current bid', '1')

    await waitFor(() => {
      expect(maxBid().textContent).toContain('Don’t bid')
    })
    expect((await screen.findByRole('alert')).textContent).toBe('✕ No room for profit. Stop.')
  })

  it('saves the car in bidding, with its estimates and maximum bid', async () => {
    const { replies, fetchMock } = openCalculator()
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, CALCULATED)
    await screen.findByLabelText('Current bid')
    typeEstimates()
    await screen.findByText(/a max bid of \$6,545/)

    const saved = makeCar({ max_bid_cents: 654_500 })
    replies['POST /api/cars'] = () => jsonResponse(201, saved)
    replies['PUT /api/cars/9/bid-estimates'] = () =>
      jsonResponse(200, { ...ESTIMATES, saved: true, max_bid: CALCULATED.max_bid })
    replies['GET /api/cars/9'] = () => jsonResponse(200, saved)
    replies['GET /api/cars/9/bid-estimates'] = () =>
      jsonResponse(200, { ...ESTIMATES, saved: true, max_bid: CALCULATED.max_bid })
    type('Year', '2017')
    type('Make', 'Honda')
    type('Model', 'Civic')
    fireEvent.click(screen.getByRole('button', { name: 'Save as a car' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: '2017 Honda Civic' }),
    ).toBeDefined()
    expect(window.location.pathname).toBe('/cars/9')
    expect(sentBody(fetchMock, 'POST /api/cars')).toEqual({
      year: 2017,
      make: 'Honda',
      model: 'Civic',
      stage: 'bidding',
      max_bid_cents: 654_500,
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/9/bid-estimates')).toEqual(ESTIMATES)
  })
})

describe('the bid on the car page', () => {
  function openCar(car: CarDetail, estimates: SavedEstimates) {
    const replies: Record<string, () => Response> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/9': () => jsonResponse(200, car),
      'GET /api/cars/9/bid-estimates': () => jsonResponse(200, estimates),
      'POST /api/bid-calculation': () => jsonResponse(200, CALCULATED),
    }
    const fetchMock = stubApi(replies)
    window.history.replaceState(null, '', '/cars/9')
    render(<App />)
    return { replies, fetchMock }
  }

  it('offers the maximum bid for the car, without changing it by itself', async () => {
    const car = makeCar({ max_bid_cents: 600_000 })
    const { replies, fetchMock } = openCar(car, {
      ...ESTIMATES,
      saved: true,
      max_bid: CALCULATED.max_bid,
    })

    const section = await screen.findByRole('region', { name: 'Bid' })
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
    expect(section.textContent).toContain('The max bid saved on this car is $6,000.')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)

    replies['PATCH /api/cars/9'] = () => jsonResponse(200, makeCar({ max_bid_cents: 654_500 }))
    fireEvent.click(within(section).getByRole('button', { name: 'Use $6,545 as the car’s max bid' }))

    expect(await screen.findByText('Max bid set to $6,545')).toBeDefined()
    expect(sentBody(fetchMock, 'PATCH /api/cars/9')).toEqual({ max_bid_cents: 654_500 })
  })

  it('saves changed estimates', async () => {
    const { replies, fetchMock } = openCar(makeCar(), {
      ...ESTIMATES,
      saved: false,
      max_bid: CALCULATED.max_bid,
    })

    expect(
      await screen.findByText('Started from your default fees and target. Not saved yet.'),
    ).toBeDefined()
    type('Repairs', '2,000')
    replies['PUT /api/cars/9/bid-estimates'] = () =>
      jsonResponse(200, { ...ESTIMATES, saved: true, max_bid: CALCULATED.max_bid })
    fireEvent.click(screen.getByRole('button', { name: 'Save estimates' }))

    expect(await screen.findByText('Saved the estimates')).toBeDefined()
    expect(sentBody(fetchMock, 'PUT /api/cars/9/bid-estimates')).toEqual({
      ...ESTIMATES,
      repairs_cents: 200_000,
    })
  })

  it('is only there while bidding', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/9': () =>
        jsonResponse(
          200,
          makeCar({ stage: 'lost', stage_changes: [{ id: 1, stage: 'lost', date: '2026-12-29' }] }),
        ),
    })
    window.history.replaceState(null, '', '/cars/9')
    render(<App />)

    expect(await screen.findByRole('button', { name: 'Bid on it again' })).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Bid' })).toBeNull()
  })
})

describe('the bidding defaults', () => {
  it('are set on the More screen', async () => {
    const replies: Record<string, () => Response> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/health': () => jsonResponse(200, { status: 'ok', database: 'ok' }),
      'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
    }
    const fetchMock = stubApi(replies)
    window.history.replaceState(null, '', '/more')
    render(<App />)

    const section = await screen.findByRole('region', { name: 'Bidding' })
    expect(await within(section).findByLabelText('Auction fee')).toHaveProperty('value', '10.00')
    type('Auction fee', '12.5')
    type('Target profit as', 'amount')
    type('Target profit', '1,500')
    replies['PUT /api/bid-defaults'] = () => jsonResponse(200, DEFAULTS)
    fireEvent.click(within(section).getByRole('button', { name: 'Save defaults' }))

    expect(await screen.findByText('Saved the bidding defaults')).toBeDefined()
    expect(sentBody(fetchMock, 'PUT /api/bid-defaults')).toEqual({
      auction_fee_basis_points: 1_250,
      auction_fee_fixed_cents: 10_000,
      target_profit_cents: 150_000,
      target_profit_basis_points: null,
    })
    expect(within(section).getByRole('link', { name: 'Bid calculator' }).getAttribute('href')).toBe(
      '/bid',
    )
  })
})

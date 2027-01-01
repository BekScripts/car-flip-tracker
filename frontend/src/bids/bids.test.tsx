import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BidDefaults, Calculation, SavedEstimates } from '../api/bids.ts'
import type { CarDetail } from '../api/cars.ts'
import App from '../App.tsx'
import { jsonResponse, stubApi } from '../testing.ts'
import bidsCss from './bids.css?raw'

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
    stage: 'bidding',
    stage_date: '2026-12-29',
    auction_date: null,
    max_bid_cents: null,
    pickup_deadline: null,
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

describe('only answers for what is on screen', () => {
  function openCalculator() {
    const replies: Record<string, () => Response | Promise<Response>> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
      'POST /api/bid-calculation': () => jsonResponse(200, CALCULATED),
    }
    const fetchMock = stubApi(replies)
    window.history.replaceState(null, '', '/bid')
    render(<App />)
    return { replies, fetchMock }
  }

  /** The calculations sent so far, as the API got them. */
  const calculations = (fetchMock: ReturnType<typeof stubApi>) =>
    fetchMock.mock.calls
      .filter(([path]) => path === '/api/bid-calculation')
      .map(([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>)

  it('shows the error with Try again, not the last answer, when a request fails', async () => {
    const { replies } = openCalculator()
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(650_000, 250_000))
    await screen.findByLabelText('Current bid')
    typeEstimates()
    type('Current bid', '6,500')
    expect(await screen.findByText(/\$45\.00 below your max/)).toBeDefined()

    replies['POST /api/bid-calculation'] = () => Promise.reject(new TypeError('Failed to fetch'))
    type('Current bid', '9,000')

    expect(screen.queryByText(/below your max/)).toBeNull()
    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain('Could not work it out')
    expect(error.textContent).toContain('Could not reach the server. Check the connection.')
    expect(screen.queryByText(/below your max|Over your max/)).toBeNull()

    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(900_000, -30_000))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect((await screen.findByRole('alert')).textContent).toBe(
      '✕ Over your max by $2,455.00. Stop.',
    )
  })

  it('gives the focus to the new Try again when it fails again without a current bid', async () => {
    const { replies } = openCalculator()
    replies['POST /api/bid-calculation'] = () => Promise.reject(new TypeError('Failed to fetch'))
    await screen.findByLabelText('Current bid')
    typeEstimates()
    const first = await screen.findByRole('button', { name: 'Try again' })
    first.focus()

    fireEvent.click(first)
    // It says it is working, so the focus waits for the answer.
    expect(screen.getByText('Working it out…', { selector: '.bid-verdict' })).toBeDefined()

    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(again).not.toBe(first)
    expect(document.activeElement).toBe(again)
  })

  it('gives the focus back once Try again works out the current bid', async () => {
    const { replies } = openCalculator()
    replies['POST /api/bid-calculation'] = () => Promise.reject(new TypeError('Failed to fetch'))
    await screen.findByLabelText('Current bid')
    typeEstimates()
    type('Current bid', '6,500')
    const retry = await screen.findByRole('button', { name: 'Try again' })
    retry.focus()

    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(650_000, 250_000))
    fireEvent.click(retry)

    // The answer is a status too, but not one that says it is loading.
    expect(await screen.findByText(/\$45\.00 below your max/)).toBeDefined()
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: 'Bid calculator' }),
      )
    })
  })

  it('says nothing under the current bid without the expected sale price, once answered', async () => {
    const { replies, fetchMock } = openCalculator()
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, { max_bid: null, at_bid: null })
    await screen.findByLabelText('Current bid')
    type('Current bid', '6,500')

    await waitFor(() => {
      expect(calculations(fetchMock).some((sent) => sent.bid_cents === 650_000)).toBe(true)
    })
    expect(await screen.findByText('Enter the expected sale price to see it.')).toBeDefined()
    await waitFor(() => {
      expect(document.querySelector('.bid-verdict')).toBeNull()
    })
    expect(screen.queryByText(/below your max|Over your max/)).toBeNull()
  })

  it('shows "Working it out…" while a slow answer is on its way', async () => {
    const { replies } = openCalculator()
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(650_000, 250_000))
    await screen.findByLabelText('Current bid')
    typeEstimates()
    type('Current bid', '6,500')
    expect(await screen.findByText(/\$45\.00 below your max/)).toBeDefined()

    const slow: { answer?: (response: Response) => void } = {}
    replies['POST /api/bid-calculation'] = () =>
      new Promise<Response>((resolve) => {
        slow.answer = resolve
      })
    type('Current bid', '6,546')

    // At once, before the request even goes out: the old answer was for another bid.
    expect(screen.queryByText(/below your max/)).toBeNull()
    expect(screen.queryByText(/Expected profit at/)).toBeNull()
    expect(screen.getByText('Working it out…', { selector: '.bid-verdict' })).toBeDefined()
    // Only the bid changed, so the maximum for these estimates stays.
    expect(maxBid().textContent).toContain('$6,545')

    // The request has gone out, and the answer is still on its way.
    await waitFor(() => {
      expect(slow.answer).toBeDefined()
    })
    expect(screen.getByText('Working it out…', { selector: '.bid-verdict' })).toBeDefined()
    slow.answer?.(jsonResponse(200, atBid(654_600, 239_940)))
    expect((await screen.findByRole('alert')).textContent).toBe('✕ Over your max by $1.00. Stop.')
  })

  it('keeps the room of the last answer while a new one is worked out', async () => {
    // The browser measures the answer. Here it is 180px tall.
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('bid-answer') && this.textContent.includes('below')
          ? 180
          : 0
      })
    const { replies } = openCalculator()
    replies['POST /api/bid-calculation'] = () => jsonResponse(200, atBid(650_000, 250_000))
    await screen.findByLabelText('Current bid')
    typeEstimates()
    type('Current bid', '6,500')
    expect(await screen.findByText(/\$45\.00 below your max/)).toBeDefined()

    replies['POST /api/bid-calculation'] = () => new Promise<Response>(() => undefined)
    type('Repairs', '1,600')

    const working = screen.getByText('Working it out…', { selector: '.bid-verdict' })
    expect(working.parentElement?.style.minHeight).toBe('180px')
    // Only its room: nothing of the old answer.
    expect(screen.queryByText(/below your max|Expected profit at/)).toBeNull()
    height.mockRestore()
  })

  it('works out nothing while a cost cannot be read', async () => {
    const { fetchMock } = openCalculator()
    await screen.findByLabelText('Current bid')
    typeEstimates()
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
    const sent = calculations(fetchMock).length

    type('Repairs', '15oo')

    expect(await screen.findByText('Enter an amount like 1,250.50')).toBeDefined()
    expect(screen.getByLabelText('Repairs').getAttribute('aria-invalid')).toBe('true')
    expect(maxBid().textContent).not.toContain('$')
    expect(maxBid().textContent).toContain('An amount cannot be read')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(calculations(fetchMock)).toHaveLength(sent)
  })

  it('works out nothing while the bid cannot be read', async () => {
    const { fetchMock } = openCalculator()
    await screen.findByLabelText('Current bid')
    typeEstimates()
    await waitFor(() => {
      expect(maxBid().textContent).toContain('$6,545')
    })
    const sent = calculations(fetchMock).length

    type('Current bid', '9,ooo')

    expect(await screen.findByText('Enter an amount like 1,250.50')).toBeDefined()
    expect(screen.queryByText(/below your max|Over your max|Working it out/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(calculations(fetchMock)).toHaveLength(sent)
  })

  it('saves a car with the maximum for the estimates on screen, right after a change', async () => {
    const { replies, fetchMock } = openCalculator()
    await screen.findByLabelText('Current bid')
    typeEstimates()
    await screen.findByText(/a max bid of \$6,545/)

    // Repairs of $4,000.00 instead of $1,500.00 leave room for $4,272. Save before the answer.
    type('Repairs', '4,000')
    expect(screen.queryByText(/a max bid of/)).toBeNull()
    replies['POST /api/bid-calculation'] = () =>
      jsonResponse(200, {
        max_bid: { ...CALCULATED.max_bid, max_bid_cents: 427_200 },
        at_bid: null,
      })
    const saved = makeCar({ max_bid_cents: 427_200 })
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
    expect(sentBody(fetchMock, 'POST /api/cars')).toMatchObject({ max_bid_cents: 427_200 })
    expect(sentBody(fetchMock, 'PUT /api/cars/9/bid-estimates')).toEqual({
      ...ESTIMATES,
      repairs_cents: 400_000,
    })
  })
})

describe('the fees and target', () => {
  function openWith(defaults: BidDefaults) {
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/bid-defaults': () => jsonResponse(200, defaults),
      'POST /api/bid-calculation': () => jsonResponse(200, CALCULATED),
    })
    window.history.replaceState(null, '', '/bid')
    render(<App />)
    return fetchMock
  }
  const fold = () => screen.getByRole('button', { name: /^(Fees|No fees) .* · / })

  it.each([
    [DEFAULTS, 'Fees 10% + $100.00 · Target 25% of the cost'],
    [{ ...DEFAULTS, auction_fee_fixed_cents: 0 }, 'Fees 10% · Target 25% of the cost'],
    [{ ...DEFAULTS, auction_fee_basis_points: 0 }, 'Fees $100.00 · Target 25% of the cost'],
    [
      { ...DEFAULTS, target_profit_cents: 200_000, target_profit_basis_points: null },
      'Fees 10% + $100.00 · Target $2,000.00',
    ],
    [
      { ...DEFAULTS, auction_fee_basis_points: 0, auction_fee_fixed_cents: 0 },
      'No fees · Target 25% of the cost',
    ],
    [{ ...DEFAULTS, target_profit_basis_points: 0 }, 'Fees 10% + $100.00 · No target'],
  ])('fold into one closed line: %o is "%s"', async (defaults, line) => {
    openWith(defaults)

    expect((await screen.findByRole('button', { name: line })).getAttribute('aria-expanded')).toBe(
      'false',
    )
    // Out of sight, and so out of the keyboard's way.
    expect(screen.getByLabelText('Auction fee').closest('[hidden]')).not.toBeNull()
  })

  it('start open when there are no fees and no target', async () => {
    openWith({
      auction_fee_basis_points: 0,
      auction_fee_fixed_cents: 0,
      target_profit_cents: 0,
      target_profit_basis_points: null,
    })

    const line = await screen.findByRole('button', { name: 'No fees · No target' })
    expect(line.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByLabelText('Auction fee').closest('[hidden]')).toBeNull()
  })

  it('open and close, keeping what was typed, and say what is on screen', async () => {
    const fetchMock = openWith(DEFAULTS)
    await screen.findByLabelText('Current bid')
    typeEstimates()

    fireEvent.click(fold())
    expect(fold().getAttribute('aria-expanded')).toBe('true')
    const fields = document.getElementById(fold().getAttribute('aria-controls') ?? '')
    expect(fields?.contains(screen.getByLabelText('Auction fee'))).toBe(true)
    type('Auction fee', '12.5')
    type('Target profit as', 'amount')
    type('Target profit', '1,500')
    expect(fold().textContent).toBe('Fees 12.5% + $100.00 · Target $1,500.00')

    fireEvent.click(fold())
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByLabelText('Auction fee').closest('[hidden]')).not.toBeNull()
    fireEvent.click(fold())
    expect(screen.getByLabelText('Auction fee')).toHaveProperty('value', '12.5')
    expect(screen.getByLabelText('Target profit')).toHaveProperty('value', '1,500')
    // Still what is worked out with.
    await waitFor(() => {
      expect(
        fetchMock.mock.calls
          .filter(([path]) => path === '/api/bid-calculation')
          .map(([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>)
          .at(-1),
      ).toMatchObject({
        auction_fee_basis_points: 1_250,
        target_profit_cents: 150_000,
        target_profit_basis_points: null,
      })
    })
  })

  it('stay open while one of their amounts cannot be read', async () => {
    openWith(DEFAULTS)
    await screen.findByLabelText('Current bid')
    typeEstimates()
    fireEvent.click(fold())
    type('Fixed auction fee', '1oo')

    expect(maxBid().textContent).toContain('An amount cannot be read')
    expect(fold().textContent).toBe('Fees cannot be read · Target 25% of the cost')
    expect(fold().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(fold())
    expect(fold().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByLabelText('Fixed auction fee').closest('[hidden]')).toBeNull()

    type('Fixed auction fee', '100')
    expect(fold().getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(fold())
    expect(fold().getAttribute('aria-expanded')).toBe('false')
  })

  it('are all open in the bidding defaults under More', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/health': () => jsonResponse(200, { status: 'ok', database: 'ok' }),
      'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
    })
    window.history.replaceState(null, '', '/more')
    render(<App />)

    const section = await screen.findByRole('region', { name: 'Bidding' })
    await within(section).findByLabelText('Auction fee')
    expect(within(section).queryByRole('button', { expanded: false })).toBeNull()
    expect(section.querySelector('[hidden]')).toBeNull()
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
    fireEvent.click(
      within(section).getByRole('button', { name: 'Use $6,545 as the car’s max bid' }),
    )

    expect(await screen.findByText('Max bid set to $6,545')).toBeDefined()
    expect(sentBody(fetchMock, 'PATCH /api/cars/9')).toEqual({ max_bid_cents: 654_500 })
  })

  it('offers no max bid and saves nothing while an amount cannot be read', async () => {
    const { fetchMock } = openCar(makeCar({ max_bid_cents: 600_000 }), {
      ...ESTIMATES,
      saved: true,
      max_bid: CALCULATED.max_bid,
    })
    const section = await screen.findByRole('region', { name: 'Bid' })
    await within(section).findByRole('button', { name: /as the car’s max bid/ })

    type('Repairs', '15oo')

    expect(within(section).queryByRole('button', { name: /as the car’s max bid/ })).toBeNull()
    expect(section.textContent).toContain('Some amounts cannot be read. Fix them to save.')
    const saveButton = within(section).getByRole('button', { name: 'Save estimates' })
    expect(saveButton).toHaveProperty('disabled', true)
    // "I won it" is the main button of the car page.
    expect(saveButton.className).toBe('button button--secondary')
    fireEvent.click(saveButton)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('hides the max bid button until the maximum for a change is worked out', async () => {
    const { replies } = openCar(makeCar({ max_bid_cents: 600_000 }), {
      ...ESTIMATES,
      saved: true,
      max_bid: CALCULATED.max_bid,
    })
    const section = await screen.findByRole('region', { name: 'Bid' })
    await within(section).findByRole('button', { name: 'Use $6,545 as the car’s max bid' })
    replies['POST /api/bid-calculation'] = () =>
      jsonResponse(200, {
        max_bid: { ...CALCULATED.max_bid, max_bid_cents: 427_200 },
        at_bid: null,
      })

    type('Repairs', '4,000')

    expect(within(section).queryByRole('button', { name: /as the car’s max bid/ })).toBeNull()
    expect(
      await within(section).findByRole('button', { name: 'Use $4,272 as the car’s max bid' }),
    ).toBeDefined()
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

  it('keeps the focus on Save estimates when saving fails, and sends once', async () => {
    const { replies, fetchMock } = openCar(makeCar(), {
      ...ESTIMATES,
      saved: false,
      max_bid: CALCULATED.max_bid,
    })
    const button = await screen.findByRole('button', { name: 'Save estimates' })
    let answer: (response: Response) => void = () => undefined
    replies['PUT /api/cars/9/bid-estimates'] = () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      }) as unknown as Response
    button.focus()

    fireEvent.click(button)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true)
    })
    answer(jsonResponse(500, { detail: 'Internal Server Error' }))

    expect(await screen.findByText(/^Not saved\./)).toBeDefined()
    expect(document.activeElement).toBe(button)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1)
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

describe('the two places of the calculator', () => {
  /** Headings, results and everything Tab can reach, in the order of the page. */
  const inOrder = (part: HTMLElement) =>
    [
      ...part.querySelectorAll<HTMLElement>('h2, h3, [aria-label], .bid-answer, input, select, button'),
    ]
      .filter((element) => element.closest('[hidden]') === null)
      .map((element) => {
        if (element.matches('.bid-answer')) return element.textContent
        if (element instanceof HTMLInputElement) return `[${element.labels?.[0]?.textContent ?? ''}]`
        return element.getAttribute('aria-label') ?? element.textContent
      })

  const CALCULATOR = [
    'Maximum bid',
    '[Current bid]',
    '✕ Over your max by $2,455.00. Stop.Expected profit at $9,000.00: −\u2060$300.00 (24.99%)' +
      'Auction fees $754.60, total cost $9,600.60',
    'Estimates',
    '[Expected sale price]',
    '[Repairs]',
    '[Shipping]',
    '[Selling costs]',
    '[Other costs]',
    'Fees 10% + $100.00 · Target 25% of the cost',
  ]

  const replies = {
    'GET /api/auth/me': loggedIn,
    'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
    'GET /api/cars/9': () => jsonResponse(200, makeCar()),
    'GET /api/cars/9/bid-estimates': () =>
      jsonResponse(200, { ...ESTIMATES, saved: true, max_bid: CALCULATED.max_bid }),
    'POST /api/bid-calculation': () => jsonResponse(200, atBid(900_000, -30_000)),
  }

  async function openAt(path: string) {
    stubApi(replies)
    window.history.replaceState(null, '', path)
    render(<App />)
    await screen.findByLabelText('Current bid')
    if (path === '/bid') typeEstimates()
    type('Current bid', '9,000')
    await screen.findByText(/Over your max/)
    const calculator = document.querySelector<HTMLElement>('.bid-calculator')
    if (calculator === null) throw new Error('Expected the calculator')
    return calculator
  }

  it('have the answer before the plan behind it, in one order, on its own page', async () => {
    expect(inOrder(await openAt('/bid'))).toEqual([
      ...CALCULATOR,
      'Save as a car',
      '[Year]',
      '[Make]',
      '[Model]',
      'Save as a car',
    ])
    // Read out at once, where it stands.
    expect(screen.getByRole('alert').textContent).toBe('✕ Over your max by $2,455.00. Stop.')
  })

  it('have the same order on the page of a car', async () => {
    const calculator = await openAt('/cars/9')
    expect(inOrder(calculator)).toEqual([
      ...CALCULATOR,
      'Save estimates',
      'Use $6,545 as the car’s max bid',
    ])
    expect(screen.getByRole('alert').textContent).toBe('✕ Over your max by $2,455.00. Stop.')
  })

  it('keep the maximum, the current bid and its answer together, and apart from the plan', async () => {
    const calculator = await openAt('/bid')
    const [result, plan] = calculator.children
    for (const part of [maxBid(), screen.getByLabelText('Current bid'), screen.getByRole('alert')]) {
      expect(result?.contains(part)).toBe(true)
    }
    for (const part of [
      screen.getByLabelText('Repairs'),
      screen.getByRole('button', { name: 'Save as a car' }),
    ]) {
      expect(plan?.contains(part)).toBe(true)
    }
    expect(calculator.closest('.bid-page')).not.toBeNull()
  })

  it('leave the page of a car without the columns, what stays in view and the smaller headings', async () => {
    const calculator = await openAt('/cars/9')
    expect(calculator.closest('.bid-page')).toBeNull()

    const css = bidsCss.replaceAll(/\/\*[^]*?\*\//g, '')
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
      selector: selector.trim(),
      body,
    }))
    const own = rules.filter(({ selector }) => selector.startsWith('.bid-page '))
    const shared = rules.filter((rule) => !own.includes(rule))
    expect(own.some(({ body }) => body.includes('position: sticky'))).toBe(true)
    expect(shared.filter(({ body }) => /sticky|grid/.test(body))).toEqual([])
    // The headings as they were, and the two groups as if they were not there.
    const bodyOf = (selector: string) =>
      shared.find((rule) => rule.selector === selector)?.body.replaceAll(/\s+/g, ' ').trim()
    expect(bodyOf('.bid-calculator__heading')).toBe('margin: 0.5rem 0 0; font-size: 1rem;')
    expect(bodyOf('.bid-calculator__result,\n.bid-calculator__plan')).toBe('display: contents;')

    // And nothing of it on a phone or a tablet.
    const [narrow = '', desk] = css.split('@media (min-width: 64rem)')
    expect(desk).toBeDefined()
    expect(narrow).not.toMatch(/sticky|grid/)
  })
})

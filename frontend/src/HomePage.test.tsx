import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Car } from './api/cars.ts'
import { save } from './api/data.ts'
import type { LoanList, LoanSummary } from './api/loans.ts'
import type { Summary } from './api/summary.ts'
import App from './App.tsx'
import { jsonResponse, stubApi } from './testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

function car(fields: Partial<Car>): Car {
  return {
    id: 1,
    year: 2018,
    make: 'Toyota',
    model: 'Camry',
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
    stage_date: '2026-03-02',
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
    created_at: '2026-03-02T15:00:00Z',
    updated_at: '2026-03-02T15:00:00Z',
    ...fields,
  }
}

const empty: Summary = {
  year: 2026,
  money_tied_up_cents: 0,
  profit_cents: 0,
  cars_sold: 0,
  average_profit_cents: null,
  average_days_held: null,
  in_progress: [],
  recently_sold: [],
  has_cars: false,
}

/** A loan as the list sends it: Westlake, for the Camry, with nothing overdue. */
function loan(fields: Partial<LoanSummary>): LoanSummary {
  return {
    id: 1,
    lender: 'Westlake Floor Plan',
    start_date: '2026-11-01',
    principal_cents: 1000000,
    apr_basis_points: 730,
    term_months: 12,
    monthly_payment_cents: 86500,
    first_due_date: '2026-12-01',
    fees_cents: 0,
    notes: null,
    created_at: '2026-11-01T15:00:00Z',
    updated_at: '2026-11-01T15:00:00Z',
    cars: [{ id: 1, year: 2018, make: 'Toyota', model: 'Camry', trim: null, stage: 'repair' }],
    paid_cents: 0,
    paid_principal_cents: 0,
    paid_interest_cents: 0,
    paid_overpaid_cents: 0,
    balance_cents: 1000000,
    payoff_cents: 1011600,
    next_due: { date: '2027-01-01', amount_cents: 86500 },
    overdue_cents: 0,
    progress_basis_points: 0,
    ...fields,
  }
}

const loanList = (...loans: LoanSummary[]): LoanList => ({
  loans,
  owed_cents: 0,
  due_this_month_cents: 0,
  interest_paid_this_year_cents: 0,
})

/** A summary with one car in progress, so Home shows the overview. */
const withCars: Summary = { ...empty, has_cars: true, in_progress: [car({ id: 1 })] }

type Reply = () => Response | Promise<Response>

function openHome(summary: Summary, loans: Reply = () => jsonResponse(200, loanList())) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/summary': () => jsonResponse(200, summary),
    'GET /api/loans': loans,
  }
  const fetchMock = stubApi(replies)
  render(<App />)
  return { replies, fetchMock }
}

/** A phone, or a screen 900px wide or more. */
function screenWidth(desk: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desk && query === '(min-width: 56.25rem)',
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

const calls = (fetchMock: ReturnType<typeof stubApi>, path: string) =>
  fetchMock.mock.calls.filter(([called]) => called === path).length

const stat = (label: string, scope: HTMLElement = document.body) =>
  within(scope).getByText(label).closest('dl')?.textContent

describe('the home screen', () => {
  it('helps to add the first car, or to work out a bid first', async () => {
    openHome(empty)

    expect(await screen.findByText('No cars yet')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Add your first car' }).getAttribute('href')).toBe(
      '/cars/new',
    )
    expect(screen.getByRole('link', { name: 'Work out a bid first' }).getAttribute('href')).toBe(
      '/bid',
    )
    expect(screen.queryByText('Money tied up')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Add car' })).toBeNull()
    expect(screen.queryByText(/overdue payments/)).toBeNull()
  })

  it('shows the title with today’s date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 30, 9, 0))
    openHome(withCars)

    expect(await screen.findByText('Wednesday, Dec 30, 2026')).toBeDefined()
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
  })

  it('shows the money tied up, the cars in each stage, and the cars in one list', async () => {
    openHome({
      ...empty,
      money_tied_up_cents: 1_573_450,
      has_cars: true,
      in_progress: [
        car({ id: 1, max_bid_cents: 600_000 }),
        car({ id: 2, make: 'Honda', model: 'Accord', stage: 'repair' }),
        car({ id: 3, make: 'Ford', model: 'F-150', stage: 'listed' }),
        car({ id: 4, make: 'Kia', model: 'Soul', stage: 'repair' }),
      ],
    })

    expect(await screen.findByText('Money tied up')).toBeDefined()
    expect(stat('Money tied up')).toBe('Money tied up$15,734.50Your own cash in 3 unsold cars')
    const stages = within(screen.getByRole('list', { name: 'Cars by stage' })).getAllByRole(
      'listitem',
    )
    expect(stages.map((stage) => stage.textContent)).toEqual([
      '1 Bidding',
      '0 Bought',
      '0 Shipping',
      '2 Repair',
      '1 Listed',
    ])

    // One list in the order the API gives, without a heading per stage.
    const inProgress = screen.getByRole('region', { name: 'In progress' })
    expect(within(inProgress).queryAllByRole('heading', { level: 3 })).toEqual([])
    const rows = within(inProgress)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
    expect(rows).toEqual(['/cars', '/cars/1', '/cars/2', '/cars/3', '/cars/4'])
    expect(within(inProgress).getByRole('link', { name: 'All cars' }).className).toContain(
      'button--quiet',
    )
    expect(within(inProgress).getByRole('link', { name: /Toyota Camry/ }).textContent).toContain(
      'Max bid',
    )
  })

  it.each([
    [[car({ id: 1 })], 'Money tied up$0.00'],
    [
      [car({ id: 1 }), car({ id: 2, stage: 'bought' })],
      'Money tied up$0.00Your own cash in 1 unsold car',
    ],
  ])('counts the unsold cars, not the ones in bidding', async (inProgress, text) => {
    openHome({ ...empty, has_cars: true, in_progress: inProgress })

    expect(await screen.findByText('Money tied up')).toBeDefined()
    expect(stat('Money tied up')).toBe(text)
  })

  it('shows the year so far, and no profit yet', async () => {
    openHome(withCars)

    const year = await screen.findByRole('region', { name: '2026 so far' })
    expect(
      within(year)
        .getAllByRole('term')
        .map((term) => term.closest('dl')?.textContent),
    ).toEqual([
      'Profit$0.00',
      'Cars sold0',
      'Average profit per carNone yet',
      'Average days heldNone yet',
    ])
  })

  it('shows a loss with its sign, and the recent sales with Profit or Loss above', async () => {
    openHome({
      ...empty,
      profit_cents: -42_500,
      cars_sold: 2,
      average_profit_cents: -21_250,
      average_days_held: 52,
      has_cars: true,
      recently_sold: [
        {
          car: car({ id: 4, stage: 'sold', sale_date: '2026-05-15', sale_price_cents: 807_500 }),
          profit_cents: -82_500,
        },
        {
          car: car({ id: 5, make: 'Honda', stage: 'sold', sale_date: '2026-04-02' }),
          profit_cents: 40_000,
        },
      ],
    })

    const year = await screen.findByRole('region', { name: '2026 so far' })
    expect(stat('Profit', year)).toBe('Profit−⁠$425.00')
    expect(stat('Cars sold', year)).toBe('Cars sold2')
    expect(stat('Average profit per car', year)).toBe('Average profit per car−⁠$212.50')
    expect(stat('Average days held', year)).toBe('Average days held52')

    const sold = within(screen.getByRole('region', { name: 'Recently sold' })).getAllByRole('link')
    expect(sold.map((link) => link.textContent)).toEqual([
      '2018 Toyota CamrySold May 15, 2026Loss −⁠$825.00',
      '2018 Honda CamrySold Apr 2, 2026Profit +$400.00',
    ])
    expect(screen.getByText('Loss').className).toBe('list-row__value-label')
    expect(sold[0]?.getAttribute('href')).toBe('/cars/4')
    expect(screen.getByText('No cars in progress')).toBeDefined()
  })

  it.each([
    ['a phone', false],
    ['a desk', true],
  ])('has one Add car and one Bid calculator on %s, where they are seen', async (_, desk) => {
    screenWidth(desk)
    openHome(withCars, () => jsonResponse(200, loanList(loan({ overdue_cents: 86_500 }))))

    const add = await screen.findByRole('link', { name: 'Add car' })
    expect(screen.getAllByRole('link', { name: 'Add car' })).toHaveLength(1)
    expect(add.getAttribute('href')).toBe('/cars/new')
    const bid = screen.getByRole('link', { name: 'Bid calculator' })
    expect(screen.getAllByRole('link', { name: 'Bid calculator' })).toHaveLength(1)
    expect(bid.getAttribute('href')).toBe('/bid')
    expect(add.className).toBe('button button--primary')
    expect(bid.className).toBe('button button--secondary')
    expect(add.querySelector('svg')).not.toBeNull()

    // The keyboard meets them where they are: beside the title at a desk, under the money on a phone.
    const overdue = await screen.findByRole('link', { name: /Overdue loan payment/ })
    const before = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before(bid, overdue)).toBe(desk)
    expect(before(screen.getByText('Money tied up'), add)).toBe(!desk)
    expect(before(add, bid)).toBe(true)
  })
})

describe('overdue loan payments on Home', () => {
  it('lists the overdue loans first, in the order of the Loans screen', async () => {
    openHome(withCars, () =>
      jsonResponse(
        200,
        loanList(
          loan({ id: 1, lender: 'Credit Union', overdue_cents: 0 }),
          loan({
            id: 2,
            lender: 'Westlake Floor Plan',
            overdue_cents: 213_238,
            next_due: { date: '2027-01-15', amount_cents: 86_500 },
          }),
          loan({
            id: 3,
            lender: 'NextGear',
            overdue_cents: 50_000,
            next_due: { date: '2027-01-05', amount_cents: 50_000 },
          }),
        ),
      ),
    )

    const attention = await screen.findByRole('region', { name: 'Needs attention' })
    const alerts = within(attention).getAllByRole('link')
    expect(alerts.map((link) => link.textContent)).toEqual([
      'Overdue loan payment NextGear · 2018 Toyota Camry$500.00',
      'Overdue loan payment Westlake Floor Plan · 2018 Toyota Camry$2,132.38',
    ])
    expect(alerts.map((link) => link.getAttribute('href'))).toEqual(['/loans/3', '/loans/2'])
    expect(screen.queryByText(/Credit Union/)).toBeNull()
  })

  it('names the lender and every car of a loan over two cars, as the amount is the whole loan’s', async () => {
    openHome(withCars, () =>
      jsonResponse(
        200,
        loanList(
          loan({
            overdue_cents: 115_503,
            cars: [
              { id: 1, year: 2017, make: 'Toyota', model: 'RAV4', trim: 'XLE', stage: 'bought' },
              {
                id: 2,
                year: 2021,
                make: 'Mercedes-Benz',
                model: 'G 63',
                trim: 'AMG',
                stage: 'listed',
              },
            ],
          }),
        ),
      ),
    )

    const alert = await screen.findByRole('link', { name: /Overdue loan payment/ })
    expect(alert.textContent).toBe(
      'Overdue loan payment Westlake Floor Plan · 2017 Toyota RAV4 XLE, 2021 Mercedes-Benz G 63 AMG$1,155.03',
    )
  })

  it('leaves the section out when nothing is overdue', async () => {
    const { fetchMock } = openHome(withCars, () => jsonResponse(200, loanList(loan({}))))

    expect(await screen.findByText('Money tied up')).toBeDefined()
    await vi.waitFor(() => {
      expect(screen.queryByText('Checking for overdue payments…')).toBeNull()
    })
    expect(calls(fetchMock, '/api/loans')).toBe(1)
    expect(screen.queryByRole('region', { name: 'Needs attention' })).toBeNull()
    expect(screen.queryByText(/overdue/i)).toBeNull()
  })

  it('says it is still checking while the loans load', async () => {
    openHome(withCars, () => new Promise<Response>(() => undefined))

    expect(await screen.findByText('Money tied up')).toBeDefined()
    expect(screen.getByText('Checking for overdue payments…').getAttribute('role')).toBe('status')
    expect(screen.queryByRole('region', { name: 'Needs attention' })).toBeNull()
  })

  it('says when the loans fail, and Try again loads only the loans', async () => {
    const { replies, fetchMock } = openHome(withCars, () =>
      Promise.reject(new TypeError('Failed to fetch')),
    )

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      'Could not check for overdue paymentsCould not reach the server. Check the connection.',
    )
    // The rest of Home stays.
    expect(screen.getByText('Money tied up')).toBeDefined()

    replies['GET /api/loans'] = () =>
      jsonResponse(200, loanList(loan({ id: 7, overdue_cents: 86_500 })))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('link', { name: /Overdue loan payment/ })).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(calls(fetchMock, '/api/summary')).toBe(1)
    expect(calls(fetchMock, '/api/loans')).toBe(2)
  })

  it('says when the loans fail, even with an older answer in memory', async () => {
    const { replies } = openHome(withCars, () =>
      jsonResponse(200, loanList(loan({ overdue_cents: 86_500 }))),
    )
    expect(await screen.findByRole('link', { name: /Overdue loan payment/ })).toBeDefined()

    replies['GET /api/loans'] = () => new Response('Bad gateway', { status: 502 })
    await act(() => save(() => Promise.resolve()))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not check for overdue payments',
    )
    expect(screen.queryByRole('link', { name: /Overdue loan payment/ })).toBeNull()
  })

  it('shows only the summary’s error when the summary fails', async () => {
    const { replies } = openHome(withCars, () => Promise.reject(new TypeError('Failed to fetch')))
    replies['GET /api/summary'] = () => new Response('Bad gateway', { status: 502 })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByText(/overdue payments/)).toBeNull()
    expect(screen.queryByText('Money tied up')).toBeNull()
  })
})

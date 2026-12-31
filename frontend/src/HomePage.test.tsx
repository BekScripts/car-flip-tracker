import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Alert, AlertList, SnoozedAlert } from './api/alerts.ts'
import type { Car } from './api/cars.ts'
import { save } from './api/data.ts'
import type { LoanList, LoanSummary } from './api/loans.ts'
import type { Summary } from './api/summary.ts'
import App from './App.tsx'
import { jsonResponse, sentBody, stubApi } from './testing.ts'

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

/** An overdue loan as the alerts send it. The names of its cars come from the loans. */
const overdue = (id: number, lender: string, cents: number): Alert => ({
  kind: 'loan_overdue',
  date: null,
  amount_cents: cents,
  car: null,
  loan: { id, lender },
})

const list = (alerts: Alert[], snoozed: SnoozedAlert[] = []): AlertList => ({ alerts, snoozed })

const alertReply =
  (alerts: Alert[], snoozed: SnoozedAlert[] = []): Reply =>
  () =>
    jsonResponse(200, list(alerts, snoozed))

/** An answer that comes when the test says so. */
function later() {
  let answer: (response: Response) => void = () => undefined
  const promise = new Promise<Response>((resolve) => {
    answer = resolve
  })
  return { promise, answer }
}

const neverAnswers: Reply = () => new Promise<Response>(() => undefined)
const offline: Reply = () => Promise.reject(new TypeError('Failed to fetch'))

function openHome(
  summary: Summary,
  {
    alerts = alertReply([]),
    loans = () => jsonResponse(200, loanList()),
  }: { alerts?: Reply; loans?: Reply } = {},
) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/summary': () => jsonResponse(200, summary),
    'GET /api/alerts': alerts,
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
    expect(screen.queryByText(/attention/)).toBeNull()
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
    openHome(withCars, {
      alerts: alertReply([overdue(1, 'Westlake Floor Plan', 86_500)]),
      loans: () => jsonResponse(200, loanList(loan({ overdue_cents: 86_500 }))),
    })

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
    const overdueLoan = await screen.findByRole('link', { name: /Overdue loan payment/ })
    const before = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before(bid, overdueLoan)).toBe(desk)
    expect(before(screen.getByText('Money tied up'), add)).toBe(!desk)
    expect(before(add, bid)).toBe(true)
  })
})

const attention = () => screen.findByRole('region', { name: 'Needs attention' })

describe('overdue loan payments on Home', () => {
  it('lists the overdue loans in the order of the API, each opening its loan', async () => {
    openHome(withCars, {
      alerts: alertReply([overdue(3, 'NextGear', 50_000), overdue(2, 'Westlake', 213_238)]),
      loans: () =>
        jsonResponse(
          200,
          loanList(
            loan({ id: 1, lender: 'Credit Union' }),
            loan({ id: 2, lender: 'Westlake', overdue_cents: 213_238 }),
            loan({ id: 3, lender: 'NextGear', overdue_cents: 50_000 }),
          ),
        ),
    })

    const alerts = within(await attention()).getAllByRole('link')
    expect(alerts.map((link) => link.textContent)).toEqual([
      'Overdue loan payment NextGear · 2018 Toyota Camry$500.00',
      'Overdue loan payment Westlake · 2018 Toyota Camry$2,132.38',
    ])
    expect(alerts.map((link) => link.getAttribute('href'))).toEqual(['/loans/3', '/loans/2'])
    expect(alerts.map((link) => link.className)).toEqual(['alert-row', 'alert-row'])
    expect(screen.queryByText(/Credit Union/)).toBeNull()
  })

  it('names the lender and every car of a loan over two cars, as the amount is the whole loan’s', async () => {
    openHome(withCars, {
      alerts: alertReply([overdue(1, 'Westlake Floor Plan', 115_503)]),
      loans: () =>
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
    })

    const alert = await screen.findByRole('link', { name: /Overdue loan payment/ })
    expect(alert.textContent).toBe(
      'Overdue loan payment Westlake Floor Plan · 2017 Toyota RAV4 XLE, 2021 Mercedes-Benz G 63 AMG$1,155.03',
    )
  })

  it('waits for the names of the cars, and still shows an overdue loan when they fail', async () => {
    let fail: (error: Error) => void = () => undefined
    openHome(withCars, {
      alerts: alertReply([overdue(1, 'Westlake', 86_500)]),
      loans: () =>
        new Promise<Response>((_, reject) => {
          fail = reject
        }),
    })

    expect(await screen.findByText('Money tied up')).toBeDefined()
    expect(screen.getByText('Checking what needs attention…')).toBeDefined()
    fail(new TypeError('Failed to fetch'))

    const alert = await screen.findByRole('link', { name: /Overdue loan payment/ })
    expect(alert.textContent).toBe('Overdue loan payment Westlake$865.00')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('always shows every overdue loan, and none of them can be snoozed', async () => {
    const loans = [1, 2, 3, 4, 5, 6, 7].map((id) => overdue(id, `Lender ${String(id)}`, 100))
    openHome(withCars, { alerts: alertReply([...loans, auctionTomorrow]) })

    const section = await attention()
    expect(within(section).getAllByRole('link', { name: /Overdue loan payment/ })).toHaveLength(7)
    expect(within(section).getAllByRole('button', { name: /Snooze/ })).toHaveLength(1)
    expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull()
  })
})

const NOW = '2026-12-31'

function onNewYearsEve() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 31, 9, 0))
}

const camry = { id: 4, name: '2018 Toyota Camry' }
const westlake = { id: 9, lender: 'Westlake' }

const auctionTomorrow: Alert = {
  kind: 'auction_soon',
  date: '2027-01-01',
  amount_cents: null,
  car: camry,
  loan: null,
}

const paymentDue: Alert = {
  kind: 'loan_due',
  date: '2027-01-05',
  amount_cents: 86_500,
  car: null,
  loan: westlake,
}

const backup: Alert = { kind: 'backup', date: null, amount_cents: null, car: null, loan: null }

/** Listed cars, with ids from 1. */
const listed = (count: number): Alert[] =>
  Array.from({ length: count }, (_, index) => ({
    kind: 'listed_long',
    date: '2026-11-01',
    amount_cents: null,
    car: { id: index + 1, name: `Car ${String(index + 1)}` },
    loan: null,
  }))

/** The first line of each row that is not an overdue loan. */
const titles = (scope: HTMLElement) =>
  [...scope.querySelectorAll('.home-alert__title')].map((title) => title.textContent)

const SNOOZE = '/api/alerts/snooze'
const sent = (fetchMock: ReturnType<typeof stubApi>, method: string) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === method)

describe('what needs attention on Home', () => {
  const soon = { ...auctionTomorrow, date: NOW }
  it.each<[string, Alert, string, string | null]>([
    ['auction today', soon, 'Auction today 2018 Toyota Camry ', '/cars/4'],
    ['auction tomorrow', auctionTomorrow, 'Auction tomorrow 2018 Toyota Camry ', '/cars/4'],
    [
      // The phone can be in another time zone than the business.
      'auction on another day',
      { ...auctionTomorrow, date: '2027-01-02' },
      'Auction Jan 2, 2027 2018 Toyota Camry ',
      '/cars/4',
    ],
    [
      'pickup',
      { ...soon, kind: 'pickup', date: '2027-01-03' },
      'Pick up by Jan 3, 2027 2018 Toyota Camry ',
      '/cars/4',
    ],
    ['pickup today', { ...soon, kind: 'pickup' }, 'Pick up by today 2018 Toyota Camry ', '/cars/4'],
    [
      'pickup past',
      { ...soon, kind: 'pickup', date: '2026-12-30' },
      'Pickup deadline was Dec 30, 2026 2018 Toyota Camry ',
      '/cars/4',
    ],
    ['payment due', paymentDue, 'Payment due Jan 5, 2027 Westlake Due $865.00', '/loans/9'],
    [
      'payment due today',
      { ...paymentDue, date: NOW },
      'Payment due today Westlake Due $865.00',
      '/loans/9',
    ],
    [
      'auction passed',
      { ...soon, kind: 'auction_passed', date: '2026-12-20' },
      'Auction was Dec 20, 2026, still in bidding 2018 Toyota Camry ',
      '/cars/4',
    ],
    [
      'the open loan of a sold car',
      {
        kind: 'sold_loan_open',
        date: '2026-12-01',
        amount_cents: 509_100,
        car: camry,
        loan: westlake,
      },
      'Sold Dec 1, 2026, loan not paid off 2018 Toyota Camry Westlake Still owed $5,091.00',
      '/loans/9',
    ],
    [
      'title',
      { ...soon, kind: 'title', date: '2026-11-27' },
      'Title not ticked off, bought 34 days ago 2018 Toyota Camry ',
      '/cars/4',
    ],
    [
      'repairs',
      { kind: 'repairs_over', date: null, amount_cents: 12_050, car: camry, loan: null },
      'Repairs above the estimate 2018 Toyota Camry Over by $120.50',
      '/cars/4',
    ],
    [
      'listed long',
      { ...soon, kind: 'listed_long', date: '2026-11-11' },
      'Listed for 50 days 2018 Toyota Camry ',
      '/cars/4',
    ],
    [
      'backup',
      backup,
      'No good backup in the last 48 hours Check that the server was on at night, then run ' +
        'scripts/backup.sh there and read what it says. Step 9 of docs/server-setup.md explains it. ',
      null,
    ],
  ])('says it in words and opens where it is fixed: %s', async (_, alert, words, to) => {
    onNewYearsEve()
    openHome(withCars, { alerts: alertReply([alert]) })

    const section = await attention()
    const row = section.querySelector('.home-alert__open')
    expect(row?.textContent).toBe(words)
    expect(row?.getAttribute('href') ?? null).toBe(to)
    // The backup opens nothing.
    expect(within(section).queryAllByRole('link')).toHaveLength(to === null ? 0 : 1)
    expect(within(section).getAllByRole('button', { name: /^Snooze/ })).toHaveLength(1)
    expect(section.textContent).not.toMatch(/illegal|required|allowed|must|law/i)
  })

  it('keeps the order of the API, after the overdue loans', async () => {
    onNewYearsEve()
    openHome(withCars, {
      alerts: alertReply([overdue(1, 'Westlake', 100), paymentDue, backup, auctionTomorrow]),
    })

    const section = await attention()
    expect(titles(section)).toEqual([
      'Payment due Jan 5, 2027',
      'No good backup in the last 48 hours',
      'Auction tomorrow',
    ])
    expect(within(section).getAllByRole('link')[0]?.textContent).toContain('Overdue loan payment')
  })

  it('leaves the section out when nothing needs attention', async () => {
    const { fetchMock } = openHome(withCars, {
      loans: () => jsonResponse(200, loanList(loan({}))),
    })

    expect(await screen.findByText('Money tied up')).toBeDefined()
    await waitFor(() => {
      expect(screen.queryByText('Checking what needs attention…')).toBeNull()
    })
    expect(calls(fetchMock, '/api/alerts')).toBe(1)
    expect(calls(fetchMock, '/api/loans')).toBe(1)
    expect(screen.queryByText(/attention/i)).toBeNull()
    expect(screen.queryByText(/overdue/i)).toBeNull()
    expect(screen.queryByText(/snoozed/i)).toBeNull()
  })

  it('shows the first 5, then all of them, and the focus goes to the sixth', async () => {
    openHome(withCars, { alerts: alertReply([overdue(1, 'Westlake', 100), ...listed(7)]) })

    const section = await attention()
    expect(titles(section)).toHaveLength(5)
    const button = within(section).getByRole('button', { name: 'Show all 8 alerts' })
    button.focus()
    fireEvent.click(button)

    expect(titles(section)).toHaveLength(7)
    expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull()
    expect(document.activeElement?.getAttribute('href')).toBe('/cars/6')
  })

  it('has no Show all for 5', async () => {
    openHome(withCars, { alerts: alertReply(listed(5)) })

    expect(titles(await attention())).toHaveLength(5)
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
  })

  it('shows the alerts under the start of an app without cars too', async () => {
    openHome(empty, { alerts: alertReply([backup]) })

    expect(titles(await attention())).toEqual(['No good backup in the last 48 hours'])
    expect(screen.getByText('No cars yet')).toBeDefined()
  })

  it('says it is still checking while the alerts load', async () => {
    openHome(withCars, { alerts: neverAnswers })

    expect(await screen.findByText('Money tied up')).toBeDefined()
    expect(screen.getByText('Checking what needs attention…').getAttribute('role')).toBe('status')
    expect(screen.queryByRole('region', { name: 'Needs attention' })).toBeNull()
  })

  it('says when the alerts fail, and Try again loads only the alerts', async () => {
    const { replies, fetchMock } = openHome(withCars, { alerts: offline })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      'Could not check what needs attentionCould not reach the server. Check the connection.',
    )
    // The rest of Home stays.
    expect(screen.getByText('Money tied up')).toBeDefined()

    replies['GET /api/alerts'] = alertReply([overdue(7, 'Westlake', 86_500)])
    const retry = screen.getByRole('button', { name: 'Try again' })
    retry.focus()
    fireEvent.click(retry)

    expect(await screen.findByRole('link', { name: /Overdue loan payment/ })).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(calls(fetchMock, '/api/summary')).toBe(1)
    expect(calls(fetchMock, '/api/loans')).toBe(1)
    expect(calls(fetchMock, '/api/alerts')).toBe(2)
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Needs attention')
    })
  })

  it('gives the focus to the new Try again when it fails again', async () => {
    openHome(withCars, { alerts: offline })
    const retry = await screen.findByRole('button', { name: 'Try again' })
    retry.focus()
    fireEvent.click(retry)

    expect(await screen.findByText('Checking what needs attention…')).toBeDefined()
    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(again).not.toBe(retry)
    expect(document.activeElement).toBe(again)
  })

  it('says when the alerts fail, even with an older answer in memory', async () => {
    const { replies } = openHome(withCars, { alerts: alertReply([overdue(1, 'Westlake', 100)]) })
    expect(await screen.findByRole('link', { name: /Overdue loan payment/ })).toBeDefined()

    replies['GET /api/alerts'] = () => new Response('Bad gateway', { status: 502 })
    await act(() => save(() => Promise.resolve()))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not check what needs attention',
    )
    expect(screen.queryByRole('link', { name: /Overdue loan payment/ })).toBeNull()
  })

  it('shows only the summary’s error when the summary fails', async () => {
    const { replies } = openHome(withCars, { alerts: offline })
    replies['GET /api/summary'] = () => new Response('Bad gateway', { status: 502 })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByText(/attention/)).toBeNull()
    expect(screen.queryByText('Money tied up')).toBeNull()
  })

  it('keeps the alerts when only the summary fails to load again', async () => {
    const { replies } = openHome(withCars, { alerts: alertReply([overdue(1, 'Westlake', 100)]) })
    await attention()

    replies['GET /api/summary'] = () => new Response('Bad gateway', { status: 502 })
    await act(() => save(() => Promise.resolve()))

    expect((await screen.findByRole('alert')).textContent).toContain('Could not load')
    expect(screen.getByRole('link', { name: /Overdue loan payment/ })).toBeDefined()
  })
})

describe('snoozing an alert on Home', () => {
  const snoozed = (alert: Alert, until: string): SnoozedAlert => ({ ...alert, until })

  /** Home with an auction and a payment, and the sheet of the auction open. */
  async function openSheet() {
    onNewYearsEve()
    const home = openHome(withCars, { alerts: alertReply([auctionTomorrow, paymentDue]) })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Snooze Auction tomorrow 2018 Toyota Camry' }),
    )
    return { ...home, sheet: screen.getByRole('dialog', { name: 'Snooze' }) }
  }

  /** What the API answers after a change, and to the next load. */
  function answers(replies: Record<string, Reply>, request: string, after: AlertList) {
    replies[request] = () => jsonResponse(200, after)
    replies['GET /api/alerts'] = () => jsonResponse(200, after)
  }

  it.each([
    ['Tomorrow, Jan 1, 2027', '2027-01-01', 'Jan 1, 2027'],
    ['In 3 days, Jan 3, 2027', '2027-01-03', 'Jan 3, 2027'],
    ['In a week, Jan 7, 2027', '2027-01-07', 'Jan 7, 2027'],
  ])('puts it off with one press: %s', async (name, until, shown) => {
    const { replies, fetchMock, sheet } = await openSheet()
    expect(sheet.textContent).toContain('Auction tomorrow2018 Toyota Camry')
    answers(replies, `PUT ${SNOOZE}`, list([paymentDue], [snoozed(auctionTomorrow, until)]))
    fireEvent.click(within(sheet).getByRole('button', { name }))

    expect(await screen.findByText(`Snoozed until ${shown}`)).toBeDefined()
    expect(sentBody(fetchMock, `PUT ${SNOOZE}`)).toEqual({
      kind: 'auction_soon',
      car_id: 4,
      loan_id: null,
      until,
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Snoozed: 1' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Snooze Auction/ })).toBeNull()
    // The row went with the button that had the focus.
    expect(document.activeElement?.textContent).toBe('Needs attention')
  })

  it('puts it off until a date, from tomorrow to a year from today', async () => {
    const { replies, fetchMock, sheet } = await openSheet()
    const field = within(sheet).getByLabelText('Another date')
    expect(field.getAttribute('min')).toBe('2027-01-01')
    expect(field.getAttribute('max')).toBe('2027-12-31')
    answers(replies, `PUT ${SNOOZE}`, list([paymentDue], [snoozed(auctionTomorrow, '2027-02-14')]))
    fireEvent.change(field, { target: { value: '2027-02-14' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Snooze until this date' }))

    expect(await screen.findByText('Snoozed until Feb 14, 2027')).toBeDefined()
    expect(sentBody(fetchMock, `PUT ${SNOOZE}`)).toMatchObject({ until: '2027-02-14' })
  })

  it('sends nothing without a date', async () => {
    const { fetchMock, sheet } = await openSheet()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Snooze until this date' }))

    const field = within(sheet).getByLabelText('Another date')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field)
    expect(sent(fetchMock, 'PUT')).toHaveLength(0)
  })

  it('says until when, and Undo brings it back', async () => {
    const { replies, fetchMock, sheet } = await openSheet()
    answers(replies, `PUT ${SNOOZE}`, list([paymentDue], [snoozed(auctionTomorrow, '2027-01-03')]))
    fireEvent.click(within(sheet).getByRole('button', { name: /^In 3 days/ }))
    expect(await screen.findByText('Snoozed until Jan 3, 2027')).toBeDefined()

    const undo = `DELETE ${SNOOZE}?kind=auction_soon&car_id=4`
    answers(replies, undo, list([auctionTomorrow, paymentDue]))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByRole('button', { name: /^Snooze Auction tomorrow/ })).toBeDefined()
    expect(screen.queryByText(/Snoozed/)).toBeNull()
    expect(sent(fetchMock, 'DELETE').map(([path]) => path)).toEqual([undo.replace('DELETE ', '')])
    expect(document.activeElement?.textContent).toBe('Home')
  })

  it('moves the row at once, also while loading again is slow', async () => {
    const { replies, sheet } = await openSheet()
    replies[`PUT ${SNOOZE}`] = () =>
      jsonResponse(200, list([paymentDue], [snoozed(auctionTomorrow, '2027-01-01')]))
    replies['GET /api/alerts'] = neverAnswers
    fireEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }))

    expect(await screen.findByRole('button', { name: 'Snoozed: 1' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Snooze Auction/ })).toBeNull()
    expect(screen.queryByText('Checking what needs attention…')).toBeNull()
  })

  it('stays open and says why when it fails, with the focus on the button', async () => {
    const { replies, fetchMock, sheet } = await openSheet()
    replies[`PUT ${SNOOZE}`] = () => jsonResponse(500, {})
    const button = within(sheet).getByRole('button', { name: /^Tomorrow/ })
    button.focus()
    fireEvent.click(button)

    expect((await within(sheet).findByRole('alert')).textContent).toBe(
      'Not snoozedThe server had a problem (HTTP 500).',
    )
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(button.textContent).toBe('Tomorrow, Jan 1, 2027')
    expect(screen.queryByText(/Snoozed/)).toBeNull()

    // And it can be tried again.
    fireEvent.click(button)
    await waitFor(() => {
      expect(sent(fetchMock, 'PUT')).toHaveLength(2)
    })
  })

  it('keeps the sheet and its error when the server cannot be reached at all', async () => {
    const { replies, sheet } = await openSheet()
    for (const request of [`PUT ${SNOOZE}`, 'GET /api/alerts', 'GET /api/summary']) {
      replies[request] = offline
    }
    fireEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }))

    expect((await within(sheet).findByRole('alert')).textContent).toContain('Not snoozed')
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /Auction tomorrow/ })).toBeNull()
    })
    expect(within(sheet).getByRole('alert').textContent).toContain('Could not reach the server')
    // Its button went, so closing gives the focus to the title.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(document.activeElement?.textContent).toBe('Home')
  })

  it('shows what the server says about the day', async () => {
    const { replies, sheet } = await openSheet()
    replies[`PUT ${SNOOZE}`] = () =>
      jsonResponse(422, {
        detail: [{ loc: ['body', 'until'], msg: 'Value error, Must be after today' }],
      })
    fireEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }))
    expect((await within(sheet).findByRole('alert')).textContent).toBe(
      'Not snoozedMust be after today',
    )

    const field = within(sheet).getByLabelText('Another date')
    fireEvent.change(field, { target: { value: '2027-01-01' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Snooze until this date' }))
    expect(await within(sheet).findByText('Must be after today')).toBeDefined()
    expect(document.activeElement).toBe(field)
    expect(field).toHaveProperty('value', '2027-01-01')
  })

  it('drops an alert that is not there any more', async () => {
    const { replies, sheet } = await openSheet()
    replies[`PUT ${SNOOZE}`] = () => jsonResponse(409, { detail: 'This alert is not there now.' })
    replies['GET /api/alerts'] = alertReply([paymentDue])
    fireEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }))

    expect((await within(sheet).findByRole('alert')).textContent).toContain(
      'This alert is not there now.',
    )
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /Auction tomorrow/ })).toBeNull()
    })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(document.activeElement?.textContent).toBe('Needs attention')
  })

  it('sends once, however often it is pressed while it saves', async () => {
    const { replies, fetchMock, sheet } = await openSheet()
    const { promise, answer } = later()
    replies[`PUT ${SNOOZE}`] = () => promise
    const button = within(sheet).getByRole('button', { name: /^Tomorrow/ })
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.click(within(sheet).getByRole('button', { name: /^In a week/ }))
    fireEvent.change(within(sheet).getByLabelText('Another date'), {
      target: { value: '2027-02-14' },
    })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Snooze until this date' }))
    expect(button.textContent).toBe('Saving…')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button).toHaveProperty('disabled', false)

    // Closed meanwhile, its button in the list waits too.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    const snooze = screen.getByRole('button', { name: /^Snooze Auction/ })
    expect(snooze.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(snooze)
    expect(screen.queryByRole('dialog')).toBeNull()

    const after = list([paymentDue], [snoozed(auctionTomorrow, '2027-01-01')])
    replies['GET /api/alerts'] = () => jsonResponse(200, after)
    answer(jsonResponse(200, after))
    expect(await screen.findByText('Snoozed until Jan 1, 2027')).toBeDefined()
    expect(sent(fetchMock, 'PUT')).toHaveLength(1)
  })

  it('leaves the sheet of another alert open when the first one is done', async () => {
    const { replies, sheet } = await openSheet()
    const { promise, answer } = later()
    replies[`PUT ${SNOOZE}`] = () => promise
    fireEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: /^Snooze Payment due/ }))

    const after = list([paymentDue], [snoozed(auctionTomorrow, '2027-01-01')])
    replies['GET /api/alerts'] = () => jsonResponse(200, after)
    answer(jsonResponse(200, after))
    expect(await screen.findByText('Snoozed until Jan 1, 2027')).toBeDefined()
    expect(screen.getByRole('dialog').textContent).toContain('Payment due Jan 5, 2027Westlake')
  })

  it('says how many are snoozed, and opens them with the day they come back', async () => {
    onNewYearsEve()
    openHome(withCars, {
      alerts: alertReply(
        [],
        [snoozed(auctionTomorrow, '2027-01-03'), snoozed(paymentDue, '2027-01-04')],
      ),
    })

    const section = await attention()
    expect(section.textContent).toContain('Only what you snoozed.')
    const line = within(section).getByRole('button', { name: 'Snoozed: 2' })
    expect(line.getAttribute('aria-expanded')).toBe('false')
    expect(within(section).queryAllByRole('listitem')).toHaveLength(0)
    fireEvent.click(line)

    expect(line.getAttribute('aria-expanded')).toBe('true')
    expect(within(section).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Auction tomorrow 2018 Toyota Camry Back Jan 3, 2027 ',
      'Payment due Jan 5, 2027 Westlake Back Jan 4, 2027 Due $865.00',
    ])
  })

  /** Home with a payment that needs attention and a snoozed auction, opened. */
  async function openSnoozed() {
    onNewYearsEve()
    const home = openHome(withCars, {
      alerts: alertReply([paymentDue], [snoozed(auctionTomorrow, '2027-01-03')]),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Snoozed: 1' }))
    const button = screen.getByRole('button', {
      name: 'Bring back now Auction tomorrow 2018 Toyota Camry',
    })
    button.focus()
    return { ...home, button }
  }
  const endSnooze = `DELETE ${SNOOZE}?kind=auction_soon&car_id=4`

  it('brings one back now', async () => {
    const { replies, button } = await openSnoozed()
    answers(replies, endSnooze, list([auctionTomorrow, paymentDue]))
    fireEvent.click(button)

    expect(await screen.findByText('Back in the list')).toBeDefined()
    expect(titles(await attention())).toEqual(['Auction tomorrow', 'Payment due Jan 5, 2027'])
    expect(screen.queryByText(/Snoozed/)).toBeNull()
    expect(document.activeElement?.textContent).toBe('Needs attention')
  })

  it('says when bringing one back fails, and sends once', async () => {
    const { replies, fetchMock, button } = await openSnoozed()
    replies[endSnooze] = () => jsonResponse(500, {})
    fireEvent.click(button)
    fireEvent.click(button)

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Not brought backThe server had a problem (HTTP 500).',
    )
    expect(sent(fetchMock, 'DELETE')).toHaveLength(1)
    expect(document.activeElement).toBe(button)
    expect(screen.getByRole('button', { name: 'Snoozed: 1' })).toBeDefined()
  })

  it('moves the focus to the title when loading again fails after a snooze', async () => {
    const { replies, sheet } = await openSheet()
    replies[`PUT ${SNOOZE}`] = () =>
      jsonResponse(200, list([paymentDue], [snoozed(auctionTomorrow, '2027-01-01')]))
    replies['GET /api/alerts'] = offline
    fireEvent.click(within(sheet).getByRole('button', { name: /^Tomorrow/ }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not check what needs attention',
    )
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Home')
    })
  })
})

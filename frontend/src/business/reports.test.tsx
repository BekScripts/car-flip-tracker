import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { save } from '../api/data.ts'
import type { Report, ReportCar, ReportGroup, ReportSpan } from '../api/reports.ts'
import App from '../App.tsx'
import type { CostGroup } from '../domain/results.ts'
import { jsonResponse, stubApi } from '../testing.ts'
import reportsCss from './reports.css?raw'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const span = (fields: Partial<ReportSpan>): ReportSpan => ({
  year: 2026,
  month: null,
  cars_sold: 0,
  profit_cents: 0,
  overhead_cents: 0,
  business_profit_cents: 0,
  ...fields,
})

const months = (year: number, filled: Record<number, Partial<ReportSpan>> = {}) =>
  Array.from({ length: 12 }, (_, i) => span({ year, month: i + 1, ...filled[i + 1] }))

const costs = (cents: Partial<Record<CostGroup, number>> = {}): Report['cost_groups'] =>
  (
    ['purchase', 'auction_fees', 'shipping', 'repairs', 'selling', 'other', 'loan'] as const
  ).map((group) => ({ group, total_cents: cents[group] ?? 0 }))

const car = (id: number, fields: Partial<ReportCar> = {}): ReportCar => ({
  id,
  name: `2018 Toyota Camry ${String(id)}`,
  sale_date: '2026-03-20',
  total_cost_cents: 1_000_000,
  profit_cents: 100_000,
  return_basis_points: 1000,
  ...fields,
})

const group = (name: string, fields: Partial<ReportGroup> = {}): ReportGroup => ({
  name,
  cars_sold: 1,
  profit_cents: 100_000,
  average_profit_cents: 100_000,
  return_basis_points: 1000,
  average_days_held: 30,
  ...fields,
})

/** A year without anything in it. */
const NOTHING: Report = {
  year: 2026,
  totals: {
    revenue_cents: 0,
    total_cost_cents: 0,
    profit_cents: 0,
    overhead_cents: 0,
    business_profit_cents: 0,
    cars_sold: 0,
    average_profit_cents: null,
    average_days_held: null,
    return_basis_points: null,
  },
  periods: months(2026),
  cars: [],
  makes: [],
  auction_sources: [],
  cost_groups: costs(),
  bids: {
    won: 0,
    lost: 0,
    win_rate_basis_points: null,
    average_above_max_bid_cents: null,
    above_max_bid_cars: 0,
  },
  years: [2024, 2025, 2026],
}

/** A Camry with a profit in March, an Accord with a loss in April, and overhead in both. */
const YEAR: Report = {
  ...NOTHING,
  totals: {
    revenue_cents: 2_218_500,
    total_cost_cents: 2_000_000,
    profit_cents: 218_500,
    overhead_cents: 24_000,
    business_profit_cents: 194_500,
    cars_sold: 2,
    average_profit_cents: 109_250,
    average_days_held: 41,
    return_basis_points: 1093,
  },
  periods: months(2026, {
    3: { cars_sold: 1, profit_cents: 283_500, overhead_cents: 12_000, business_profit_cents: 271_500 },
    4: { cars_sold: 1, profit_cents: -65_000, overhead_cents: 12_000, business_profit_cents: -77_000 },
  }),
  cars: [
    car(7, { name: '2018 Toyota Camry SE', profit_cents: 283_500, return_basis_points: 2835 }),
    car(8, {
      name: '2015 Honda Accord',
      sale_date: '2026-04-02',
      profit_cents: -65_000,
      return_basis_points: -650,
    }),
  ],
  makes: [
    group('Honda', {
      profit_cents: -65_000,
      average_profit_cents: -65_000,
      return_basis_points: -650,
    }),
    group('Toyota', { cars_sold: 2, profit_cents: 283_500, average_profit_cents: 141_750 }),
  ],
  auction_sources: [group('Copart'), group('')],
  cost_groups: costs({ purchase: 1_700_000, repairs: 304_500, other: -4_500 }),
  bids: {
    won: 3,
    lost: 1,
    win_rate_basis_points: 7500,
    average_above_max_bid_cents: 50_000,
    above_max_bid_cars: 1,
  },
}

const LAST_YEAR: Report = {
  ...NOTHING,
  year: 2025,
  periods: months(2025, { 1: { overhead_cents: 9_900, business_profit_cents: -9_900 } }),
  totals: { ...NOTHING.totals, overhead_cents: 9_900, business_profit_cents: -9_900 },
}

const ALL_TIME: Report = {
  ...YEAR,
  year: null,
  periods: [
    span({ year: 2024 }),
    span({ year: 2025, overhead_cents: 9_900, business_profit_cents: -9_900 }),
    span({ year: 2026, ...pick(YEAR) }),
  ],
}

function pick({ totals }: Report): Partial<ReportSpan> {
  const { cars_sold, profit_cents, overhead_cents, business_profit_cents } = totals
  return { cars_sold, profit_cents, overhead_cents, business_profit_cents }
}

type Replies = Parameters<typeof stubApi>[0]

const answer = (report: Report) => () => jsonResponse(200, report)
const failed = () => jsonResponse(500, { detail: 'boom' })

/** An answer that waits until it is let go. */
function later(response: () => Response) {
  let go: () => void = () => undefined
  const waiting = new Promise<void>((resolve) => {
    go = resolve
  })
  return {
    reply: () => waiting.then(response),
    letGo: () =>
      act(async () => {
        go()
        await new Promise((resolve) => setTimeout(resolve))
      }),
  }
}

function open(address: string, replies: Replies) {
  const all: Replies = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    ...replies,
  }
  const fetchMock = stubApi(all)
  window.history.replaceState(null, '', address)
  render(<App />)
  return { fetchMock, replies: all }
}

const openReport = async (report: Report) => {
  open('/business/reports', { 'GET /api/reports': answer(report) })
  await screen.findByText(/^Business (profit|loss) 20/)
}

const region = (name: string) => screen.getByRole('region', { name })
const rowsOf = (name: string) =>
  within(region(name))
    .getAllByRole('listitem')
    .map((row) => said(row))
/** The text as read out: single spaces, and without the invisible mark after a minus. */
const said = (element: Element) =>
  element.textContent.replaceAll('\u2060', '').replaceAll(/\s+/g, ' ').trim()
/** The labels and values of every ledger and stat, in order. */
const pairs = (within_: Element) =>
  [...within_.querySelectorAll('dt')].map((dt) => [
    said(dt),
    dt.nextElementSibling ? said(dt.nextElementSibling) : null,
  ])
const main = () => screen.getByRole('main')
const loading = () => within(main()).getByRole('status').textContent
const period = () => screen.getByLabelText<HTMLSelectElement>('Period')
const choose = (value: string) => {
  fireEvent.change(period(), { target: { value } })
}
const requests = (fetchMock: ReturnType<typeof stubApi>) =>
  fetchMock.mock.calls.map(([path]) => path).filter((path) => path.startsWith('/api/reports'))

describe('the row on Business', () => {
  it('comes first, opens the reports and loads no figure of them', async () => {
    const { fetchMock } = open('/business', {
      'GET /api/overhead/year': failed,
      'GET /api/dealer-count': failed,
      'GET /api/dealer-license': failed,
      'GET /api/reports': answer(YEAR),
    })
    const link = await screen.findByRole('link', { name: /^Reports/ })
    expect(within(main()).getAllByRole('link')[0]).toBe(link)
    expect(link.textContent).not.toContain('$')
    await waitFor(() => {
      expect(screen.getAllByRole('alert')).toHaveLength(2)
    })
    expect(requests(fetchMock)).toEqual([])
    fireEvent.click(link)
    expect(await screen.findByText('Business profit 2026')).toBeDefined()
    expect(window.location.pathname).toBe('/business/reports')
  })
})

describe('a year', () => {
  it('shows the business profit, what it is made up of, and the other totals', async () => {
    await openReport(YEAR)
    expect(pairs(main()).slice(0, 9)).toEqual([
      ['Business profit 2026', '+$1,945.00'],
      ['Profit on cars sold', '+$2,185.00'],
      ['Minus overhead', '$240.00'],
      ['Revenue', '$22,185.00'],
      ['Total cost', '$20,000.00'],
      ['Cars sold', '2'],
      ['Average profit', '+$1,092.50'],
      ['Return', '10.93%'],
      ['Average days held', '41'],
    ])
    expect(screen.getByText(/^Overhead counts up to today\./).textContent).toContain(
      'open loan counts today’s loan cost',
    )
  })

  it('says each month with its amounts once, a loss with its word and minus sign', async () => {
    await openReport(YEAR)
    const rows = rowsOf('Business profit by month')
    expect(rows).toHaveLength(12)
    expect(rows[0]).toBe('Jan $0.00 No cars sold, no overhead')
    expect(rows[2]).toBe(
      'Mar Profit +$2,715.00 1 car sold Profit on cars +$2,835.00 Overhead $120.00',
    )
    expect(rows[3]).toBe('Apr Loss −$770.00 1 car sold Loss on cars −$650.00 Overhead $120.00')
    const april = within(region('Business profit by month')).getAllByRole('listitem')[3]
    expect(april?.querySelector('.zero-bars__fill--below')).not.toBeNull()
  })

  it('lists the cars as the API orders them, each opening its car', async () => {
    await openReport(YEAR)
    const cars = region('Cars, best profit first')
    expect(rowsOf('Cars, best profit first')).toEqual([
      '2018 Toyota Camry SESold Mar 20, 2026 Return 28.35% Profit +$2,835.00',
      '2015 Honda AccordSold Apr 2, 2026 Return −6.5% Loss −$650.00',
    ])
    expect(
      within(cars)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/cars/7', '/cars/8'])
    expect(within(cars).queryByRole('button')).toBeNull()
  })

  it('groups by make and auction source, always with the number of cars', async () => {
    await openReport(YEAR)
    expect(rowsOf('By make')).toEqual([
      'Honda Loss −$650.00 1 car sold Average profit −$650.00 Return −6.5% Average days held 30',
      'Toyota Profit +$2,835.00 2 cars sold Average profit +$1,417.50 Return 10% Average days held 30',
    ])
    expect(rowsOf('By auction source').map((row) => row.split(' Profit')[0])).toEqual([
      'Copart',
      'No auction source',
    ])
  })

  it('shows the share of each cost group, but none for one below 0', async () => {
    await openReport(YEAR)
    expect(pairs(region('Where the money goes'))).toEqual([
      ['Purchase price', '$17,000.00 85%'],
      ['Auction fees', '$0.00 0%'],
      ['Shipping', '$0.00 0%'],
      ['Repairs', '$3,045.00 15.23%'],
      ['Selling', '$0.00 0%'],
      ['Other', '−$45.00'],
      ['Loan cost', '$0.00 0%'],
      ['Total cost', '$20,000.00'],
    ])
  })

  it('never shows a small cost as a share of 0%', async () => {
    await openReport({
      ...YEAR,
      totals: { ...YEAR.totals, total_cost_cents: 123_456_789 },
      cost_groups: costs({ purchase: 123_456_289, shipping: 500 }),
    })
    expect(pairs(region('Where the money goes'))[2]).toEqual(['Shipping', '$5.00 under 0.01%'])
  })

  it.each([
    [50_000, 2, '$500.00 above your maximum bid From 2 cars with a final price and a maximum bid'],
    [-30_000, 1, '$300.00 below your maximum bid From 1 car with a final price and a maximum bid'],
    [0, 1, 'Exactly your maximum bid From 1 car with a final price and a maximum bid'],
    [null, 0, '— No lost car with a final price and a maximum bid'],
  ])('says how far lost cars went from the maximum bid: %s', async (cents, count, expected) => {
    await openReport({
      ...YEAR,
      bids: { ...YEAR.bids, average_above_max_bid_cents: cents, above_max_bid_cars: count },
    })
    expect(pairs(region('Bids'))).toEqual([
      ['Won', '3'],
      ['Lost', '1'],
      ['Win rate', '75%'],
      ['Lost cars went for, on average', expected],
    ])
  })
})

describe('figures at the edges', () => {
  it('shows a loss in total with its word and minus sign', async () => {
    await openReport({
      ...YEAR,
      totals: {
        ...YEAR.totals,
        profit_cents: -65_000,
        business_profit_cents: -89_000,
        average_profit_cents: -32_500,
        return_basis_points: -325,
      },
    })
    expect(pairs(main()).slice(0, 2)).toEqual([
      ['Business loss 2026', '−$890.00'],
      ['Loss on cars sold', '−$650.00'],
    ])
    expect(pairs(main()).slice(6, 8)).toEqual([
      ['Average profit', '−$325.00'],
      ['Return', '−3.25%'],
    ])
  })

  it('shows — for a return without a cost, and no shares', async () => {
    await openReport({
      ...YEAR,
      totals: { ...YEAR.totals, total_cost_cents: 0, cars_sold: 1, return_basis_points: null },
      cars: [car(1, { total_cost_cents: 0, return_basis_points: null })],
      makes: [group('Toyota', { return_basis_points: null })],
      auction_sources: [group('', { return_basis_points: null })],
      cost_groups: costs(),
    })
    expect(pairs(main())).toContainEqual(['Return', '—'])
    expect(rowsOf('Cars, best profit first')[0]).toContain('Return —')
    expect(rowsOf('By make')[0]).toContain('Return —')
    expect(region('Where the money goes').textContent).not.toContain('%')
  })

  it('shows one car without a button for more', async () => {
    await openReport({ ...YEAR, cars: [car(1)] })
    expect(rowsOf('Cars, best profit first')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
  })

  it('shows long names whole where they open nothing, and seven-digit amounts whole', async () => {
    const long = 'Manufacturer-with-a-very-long-name '.repeat(5).trim()
    await openReport({
      ...YEAR,
      totals: { ...YEAR.totals, business_profit_cents: -123_456_789, revenue_cents: 987_654_321 },
      cars: [car(1, { name: long, profit_cents: -123_456_789 })],
      makes: [group(long, { profit_cents: 123_456_789 })],
      auction_sources: [group(long)],
    })
    expect(screen.getByText('Business loss 2026').nextElementSibling?.textContent).toBe(
      '−\u2060$1,234,567.89',
    )
    expect(pairs(main())).toContainEqual(['Revenue', '$9,876,543.21'])
    expect(rowsOf('By make')[0]).toContain(`${long} Profit +$1,234,567.89`)
    expect(within(region('By make')).getByText(long).className).toBe('report-group__name')
    expect(rowsOf('By auction source')[0]).toContain(long)
  })
})

describe('more than ten cars', () => {
  const many = { ...YEAR, cars: Array.from({ length: 12 }, (_, i) => car(i + 1)) }

  it('shows the first ten, then all, and gives the focus to the first that was hidden', async () => {
    await openReport(many)
    expect(rowsOf('Cars, best profit first')).toHaveLength(10)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.click(screen.getByRole('button', { name: 'Show all 12 cars' }))
    expect(rowsOf('Cars, best profit first')).toHaveLength(12)
    expect(document.activeElement?.getAttribute('href')).toBe('/cars/11')
    // A tap never moves the page. After a key, focusOn scrolls by itself.
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]])
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
  })

  it('starts with ten again for another period', async () => {
    open('/business/reports', {
      'GET /api/reports': answer(many),
      'GET /api/reports?all_time=true': answer({ ...many, year: null }),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Show all 12 cars' }))
    choose('all')
    expect(await screen.findByText('Business profit, all time')).toBeDefined()
    expect(rowsOf('Cars, best profit first')).toHaveLength(10)
  })
})

describe('an empty period', () => {
  it('says that nothing is recorded, with its overhead and no averages', async () => {
    await openReport(NOTHING)
    expect(screen.getByText('Nothing recorded in 2026')).toBeDefined()
    expect(pairs(main())).toEqual([
      ['Business profit 2026', '$0.00'],
      ['Profit on cars sold', '$0.00'],
      ['Minus overhead', '$0.00'],
      ['Revenue', '$0.00'],
      ['Total cost', '$0.00'],
      ['Cars sold', '0'],
      ['Average profit', '—'],
      ['Return', '—'],
      ['Average days held', '—'],
    ])
    expect(screen.queryAllByRole('region')).toEqual([])
  })

  it('still shows the overhead of a year without sales, and the bids without a rate', async () => {
    open('/business/reports?year=2025', { 'GET /api/reports?year=2025': answer(LAST_YEAR) })
    expect(await screen.findByText('No cars sold in 2025')).toBeDefined()
    expect(pairs(main()).slice(0, 3)).toEqual([
      ['Business loss 2025', '−$99.00'],
      ['Profit on cars sold', '$0.00'],
      ['Minus overhead', '$99.00'],
    ])
    expect(rowsOf('Business profit by month')[0]).toBe(
      'Jan Loss −$99.00 0 cars sold Profit on cars $0.00 Overhead $99.00',
    )
    expect(pairs(region('Bids'))[2]).toEqual(['Win rate', '—'])
    expect(screen.queryByRole('region', { name: 'By make' })).toBeNull()
  })

  it('shows the bids of a period with nothing else in it', async () => {
    await openReport({
      ...NOTHING,
      bids: { ...NOTHING.bids, lost: 1, win_rate_basis_points: 0 },
    })
    expect(screen.getByText('No cars sold in 2026')).toBeDefined()
    expect(pairs(region('Bids'))[2]).toEqual(['Win rate', '0%'])
    expect(screen.queryByRole('region', { name: 'Business profit by month' })).toBeNull()
  })
})

describe('the period', () => {
  it('starts with this year, and offers all time and every year, the latest first', async () => {
    await openReport(YEAR)
    expect(period().value).toBe('2026')
    expect([...period().options].map((option) => option.text)).toEqual([
      'All time',
      '2026',
      '2025',
      '2024',
    ])
    expect(window.location.search).toBe('')
  })

  it('is in the address, keeps the focus, and shows each year of all time', async () => {
    open('/business/reports', {
      'GET /api/reports': answer(YEAR),
      'GET /api/reports?all_time=true': answer(ALL_TIME),
      'GET /api/reports?year=2025': answer(LAST_YEAR),
    })
    await screen.findByText('Business profit 2026')
    const before = window.history.length
    const control = period()
    control.focus()
    choose('all')
    expect(await screen.findByText('Business profit, all time')).toBeDefined()
    expect(window.location.search).toBe('?all_time=true')
    expect(period().value).toBe('all')
    expect(rowsOf('Business profit by year').map((row) => row.slice(0, 11))).toEqual([
      '2024 $0.00 ',
      '2025 Loss −',
      '2026 Profit',
    ])
    choose('2025')
    expect(await screen.findByText('Business loss 2025')).toBeDefined()
    expect(window.location.search).toBe('?year=2025')
    expect(document.activeElement).toBe(control)
    // Going back leaves the reports, not the period before.
    expect(window.history.length).toBe(before)
  })

  it('is still there when going back from a car', async () => {
    open('/business/reports?all_time=true', {
      'GET /api/reports?all_time=true': answer(ALL_TIME),
    })
    fireEvent.click(await screen.findByRole('link', { name: /2018 Toyota Camry SE/ }))
    expect(window.location.pathname).toBe('/cars/7')
    act(() => {
      window.history.back()
    })
    expect(await screen.findByText('Business profit, all time')).toBeDefined()
    expect(window.location.search).toBe('?all_time=true')
  })

  it.each([
    '?year=abc',
    '?year=',
    '?year=1899',
    '?year=20250',
    '?all_time=false',
    '?year=2025&all_time=true',
  ])('shows this year for the address %s', async (search) => {
    const { fetchMock } = open(`/business/reports${search}`, { 'GET /api/reports': answer(YEAR) })
    expect(await screen.findByText('Business profit 2026')).toBeDefined()
    expect(window.location.search).toBe('')
    expect(requests(fetchMock)).toEqual(['/api/reports'])
  })

  it('shows this year for a year that is not one to choose, never the figures of that year', async () => {
    const thisYear = later(answer(YEAR))
    open('/business/reports?year=2031', {
      'GET /api/reports?year=2031': answer({ ...NOTHING, year: 2031 }),
      'GET /api/reports': thisYear.reply,
    })
    await waitFor(() => {
      expect(window.location.search).toBe('')
    })
    expect(screen.queryByText(/2031/)).toBeNull()
    expect(loading()).toBe('Loading…')
    await thisYear.letGo()
    expect(screen.getByText('Business profit 2026')).toBeDefined()
    expect(period().value).toBe('2026')
  })
})

describe('slow, old and failed answers', () => {
  it('shows no figures while another period loads, and never those of an older answer', async () => {
    const slow = later(answer(ALL_TIME))
    const last = later(answer(LAST_YEAR))
    open('/business/reports', {
      'GET /api/reports': answer(YEAR),
      'GET /api/reports?all_time=true': slow.reply,
      'GET /api/reports?year=2025': last.reply,
    })
    await screen.findByText('Business profit 2026')
    choose('all')
    expect(main().textContent).not.toContain('$')
    expect(loading()).toBe('Loading…')
    choose('2025')
    await slow.letGo()
    expect(main().textContent).not.toContain('$')
    expect(period().value).toBe('2025')
    await last.letGo()
    expect(screen.getByText('Business loss 2025')).toBeDefined()
  })

  it('keeps the older answer out when it comes after the newer one', async () => {
    const slow = later(answer(ALL_TIME))
    open('/business/reports', {
      'GET /api/reports': answer(YEAR),
      'GET /api/reports?all_time=true': slow.reply,
      'GET /api/reports?year=2025': answer(LAST_YEAR),
    })
    await screen.findByText('Business profit 2026')
    choose('all')
    choose('2025')
    expect(await screen.findByText('Business loss 2025')).toBeDefined()
    await slow.letGo()
    expect(screen.getByText('Business loss 2025')).toBeDefined()
    expect(screen.queryByText('Business profit, all time')).toBeNull()
  })

  it('shows no figures after a failure, and gives the focus to the title once it loads', async () => {
    const { replies } = open('/business/reports', { 'GET /api/reports': failed })
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not load the reportThe server had a problem (HTTP 500).',
    )
    expect(main().textContent).not.toContain('$')
    replies['GET /api/reports'] = answer(YEAR)
    const retry = screen.getByRole('button', { name: 'Try again' })
    retry.focus()
    fireEvent.click(retry)
    expect(loading()).toBe('Loading…')
    expect(await screen.findByText('Business profit 2026')).toBeDefined()
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Reports' }))
    })
  })

  it('leaves the period to choose when one of them fails', async () => {
    open('/business/reports', {
      'GET /api/reports': answer(YEAR),
      'GET /api/reports?all_time=true': failed,
      'GET /api/reports?year=2026': answer(YEAR),
    })
    await screen.findByText('Business profit 2026')
    choose('all')
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(main().textContent).not.toContain('$')
    choose('2026')
    expect(await screen.findByText('Business profit 2026')).toBeDefined()
  })

  it('drops figures that may be out of date when loading them again fails', async () => {
    const { replies } = open('/business/reports', { 'GET /api/reports': answer(YEAR) })
    await screen.findByText('Business profit 2026')
    // Something else was saved, such as Undo in a toast that was still open.
    replies['GET /api/reports'] = failed
    await act(() => save(() => Promise.resolve()))
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(main().textContent).not.toContain('$')
    const slow = later(answer({ ...YEAR, year: 2026 }))
    replies['GET /api/reports'] = slow.reply
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(main().textContent).not.toContain('$')
    expect(loading()).toBe('Loading…')
    await slow.letGo()
    expect(screen.getByText('Business profit 2026')).toBeDefined()
  })
})

describe('the page under the finger', () => {
  it('stays as tall as the window while a period loads, so a tap on it never moves the page', () => {
    expect(/\.reports__body \{[^}]*min-height: 100dvh/.test(reportsCss)).toBe(true)
  })
})

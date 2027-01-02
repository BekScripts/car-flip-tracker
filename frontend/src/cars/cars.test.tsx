import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Expense, ExpenseList } from '../api/expenses.ts'
import type { LoanDetail } from '../api/loans.ts'
import App from '../App.tsx'
import indexCss from '../index.css?raw'
import carsCss from './cars.css?raw'
import { daysBetween, formatDays, formatShortDate, today } from '../format/date.ts'
import {
  jsonResponse,
  makeCar,
  makeResults,
  makeSaleAt,
  saleAtRequest,
  sentBody,
  stubApi,
} from '../testing.ts'
import { choose, findMenu } from '../testing-server.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const loggedIn = () => jsonResponse(200, { email: 'owner@example.com' })

function makeExpense(fields: Partial<Expense> = {}): Expense {
  return {
    id: 1,
    car_id: 1,
    date: '2026-12-01',
    category: 'parts',
    description: 'Brake pads',
    vendor: 'AutoZone',
    amount_cents: 4500,
    is_refund: false,
    files: [],
    created_at: '2026-12-01T15:00:00Z',
    updated_at: '2026-12-01T15:00:00Z',
    ...fields,
  }
}

const noExpenses: ExpenseList = {
  expenses: [],
  categories: [],
  spent_cents: 0,
  refunded_cents: 0,
  total_cents: 0,
  can_add_files: false,
}

const brakePads: ExpenseList = {
  expenses: [makeExpense()],
  categories: [{ category: 'parts', total_cents: 4500 }],
  spent_cents: 4500,
  refunded_cents: 0,
  total_cents: 4500,
  can_add_files: false,
}

function open(path: string) {
  window.history.replaceState(null, '', path)
  render(<App />)
}

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe('adding a car', () => {
  it('in bidding asks only for what bidding needs', async () => {
    const added = makeCar({ id: 7 })
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'POST /api/cars': () => jsonResponse(201, added),
      'GET /api/cars/7': () => jsonResponse(200, added),
    })
    open('/cars/new')

    fireEvent.click(await screen.findByRole('button', { name: /Bidding/ }))
    expect(screen.queryByLabelText('Purchase price')).toBeNull()
    type('Year', '2018')
    type('Make', 'Toyota')
    type('Model', 'Camry')
    type('Max bid', '6,000')
    fireEvent.click(screen.getByRole('button', { name: 'Add car' }))

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: '2018 Toyota Camry',
      }),
    ).toBeDefined()
    expect(window.location.pathname).toBe('/cars/7')
    expect(sentBody(fetchMock, 'POST /api/cars')).toEqual({
      year: 2018,
      make: 'Toyota',
      model: 'Camry',
      auction_date: null,
      max_bid_cents: 600000,
      stage: 'bidding',
    })
  })

  it('in repair asks for the purchase', async () => {
    const added = makeCar({
      id: 8,
      stage: 'repair',
      purchase_price_cents: 720000,
      purchase_date: '2026-12-01',
    })
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'POST /api/cars': () => jsonResponse(201, added),
      'GET /api/cars/8': () => jsonResponse(200, added),
    })
    open('/cars/new')

    fireEvent.click(await screen.findByRole('button', { name: /Repair/ }))
    expect(screen.queryByLabelText('Max bid')).toBeNull()
    type('Year', '2016')
    type('Make', 'Honda')
    type('Model', 'Accord')
    type('Purchase price', '7200')
    type('Purchase date', '2026-12-01')
    fireEvent.click(screen.getByRole('button', { name: 'Add car' }))

    expect(await screen.findByRole('button', { name: 'List it' })).toBeDefined()
    expect(sentBody(fetchMock, 'POST /api/cars')).toEqual({
      year: 2016,
      make: 'Honda',
      model: 'Accord',
      purchase_price_cents: 720000,
      purchase_date: '2026-12-01',
      stage: 'repair',
    })
  })

  it('keeps what was typed when saving fails, across changing the stage', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'POST /api/cars': () =>
        jsonResponse(422, {
          detail: [
            {
              loc: ['body', 'year'],
              msg: 'Value error, Must be from 1900 to 2027',
            },
          ],
        }),
    }
    stubApi(replies)
    open('/cars/new')

    fireEvent.click(await screen.findByRole('button', { name: /Bidding/ }))
    type('Year', '2208')
    type('Make', 'Toyota')
    type('Model', 'Camry')
    fireEvent.click(screen.getByRole('button', { name: 'Add car' }))

    const error = await screen.findByText('Must be from 1900 to 2027')
    expect(screen.getByLabelText('Year').getAttribute('aria-describedby')).toBe(error.id)
    expect(screen.getByLabelText('Year')).toHaveProperty('value', '2208')
    expect(screen.getByLabelText('Make')).toHaveProperty('value', 'Toyota')

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.click(screen.getByRole('button', { name: /Bought/ }))
    expect(screen.getByLabelText('Model')).toHaveProperty('value', 'Camry')
  })
})

describe('the car page', () => {
  it('records a won bid with its price and date', async () => {
    const bidding = makeCar()
    const bought = makeCar({
      stage: 'bought',
      stage_date: today(),
      purchase_price_cents: 850000,
      purchase_date: today(),
      stage_changes: [...bidding.stage_changes, { id: 2, stage: 'bought', date: today() }],
    })
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, bidding),
      'POST /api/cars/1/stage': () => jsonResponse(200, bought),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'I won it' }))
    const sheet = screen.getByRole('dialog', { name: 'I won it' })
    type('Winning bid', '8,500')
    replies['GET /api/cars/1'] = () => jsonResponse(200, bought)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('button', { name: 'It’s on its way' })).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    await screen.findByText('Break-even price')
    // The costs of the bought car may still be loading, which is a status too.
    expect(screen.getAllByRole('status').at(-1)?.textContent).toBe('Moved to bought')
    expect(sentBody(fetchMock, 'POST /api/cars/1/stage')).toEqual({
      stage: 'bought',
      date: today(),
      purchase_price_cents: 850000,
    })
  })

  it('records a lost bid with what the car went for', async () => {
    const bidding = makeCar()
    const lost = makeCar({
      stage: 'lost',
      stage_date: today(),
      lost_sold_for_cents: 910000,
    })
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, bidding),
      'POST /api/cars/1/stage': () => jsonResponse(200, lost),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Didn’t get it' }))
    type('What it sold for', '9100')
    replies['GET /api/cars/1'] = () => jsonResponse(200, lost)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('button', { name: 'Bid on it again' })).toBeDefined()
    expect(figures()).toContain('It went for: $9,100.00')
    expect(sentBody(fetchMock, 'POST /api/cars/1/stage')).toEqual({
      stage: 'lost',
      date: today(),
      lost_sold_for_cents: 910000,
    })
  })

  it('makes a link only of a web address', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ link: 'javascript:alert(1)' })),
    }
    stubApi(replies)
    open('/cars/1')

    expect(await screen.findByText('javascript:alert(1)')).toBeDefined()
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).toBeNull()

    cleanup()
    replies['GET /api/cars/1'] = () => jsonResponse(200, makeCar({ link: 'https://example.com/1' }))
    open('/cars/1')

    const link = await screen.findByRole('link', {
      name: 'https://example.com/1',
    })
    expect(link.getAttribute('href')).toBe('https://example.com/1')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('makes the link 44px tall, in the accent text color', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ link: 'https://example.com/1' })),
    })
    open('/cars/1')

    const link = await screen.findByRole('link', { name: 'https://example.com/1' })
    expect(link.className).toBe('link-text')
    const rule = carsCss.slice(carsCss.indexOf('a.link-text {'))
    const declarations = rule.slice(0, rule.indexOf('}'))
    expect(declarations).toContain('min-height: 2.75rem;')
    expect(declarations).toContain('color: var(--accent-text);')
    // It takes over the padding of its row, so a long one that wraps keeps its room to the lines.
    expect(declarations).toContain('margin-block: -0.625rem;')
    expect(declarations).toContain('padding-block: 0.625rem;')
  })

  it('warns what goes with a car before deleting it', async () => {
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
      'GET /api/cars/1/deletion': () => jsonResponse(200, { expenses: 2, stage_changes: 3, refusal: null }),
      'DELETE /api/cars/1': () => new Response(null, { status: 204 }),
      'GET /api/cars': () => jsonResponse(200, []),
    })
    open('/cars/1')

    await choose('More', 'Delete car')
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete this car?',
    })
    expect(dialog.textContent).toContain('This also deletes 2 expenses and its stage history (3')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete car' }))

    expect(await screen.findByText('No cars yet')).toBeDefined()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
  })

  it.each([
    [1, 0, 'This also deletes 1 offer and its stage history (3 changes).'],
    [2, 4, 'This also deletes 4 paperwork items, 2 offers and its stage history (3 changes).'],
  ])('counts %i of its offers before deleting it', async (offers, paperwork_items, words) => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
      'GET /api/cars/1/deletion': () =>
        jsonResponse(200, { expenses: 0, paperwork_items, offers, stage_changes: 3, refusal: null }),
    })
    open('/cars/1')

    await choose('More', 'Delete car')
    const dialog = await screen.findByRole('dialog', { name: 'Delete this car?' })
    expect(dialog.textContent).toContain(words)
  })

  it('says why a car in a loan cannot be deleted, without offering to delete it', async () => {
    const refusal = 'This car is in a loan with Westlake Floor Plan. Remove it from the loan first.'
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
      'GET /api/cars/1/deletion': () =>
        jsonResponse(200, { expenses: 2, stage_changes: 3, refusal }),
    })
    open('/cars/1')

    await choose('More', 'Delete car')
    const dialog = await screen.findByRole('dialog', {
      name: 'This car cannot be deleted',
    })
    expect(dialog.textContent).toContain(refusal)
    expect(dialog.textContent).not.toContain('This also deletes')
    expect(within(dialog).queryByRole('button', { name: 'Delete car' })).toBeNull()

    fireEvent.click(within(dialog).getByText('Close'))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
  })

  it('undoes a mistaken win after naming the purchase it removes, then wins again', async () => {
    const listed = makeCar({
      stage: 'listed',
      stage_date: '2026-03-10',
      purchase_price_cents: 850000,
      purchase_date: '2026-03-03',
      listed_date: '2026-03-10',
    })
    const bidding = makeCar({
      stage_date: today(),
      stage_changes: [
        { id: 1, stage: 'listed', date: '2026-03-10' },
        { id: 2, stage: 'bidding', date: today() },
      ],
    })
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, listed),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      'DELETE /api/cars/1/purchase': () => jsonResponse(200, bidding),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    await choose('More', 'Undo the win')
    const dialog = screen.getByRole('dialog', { name: 'Undo the win?' })
    expect(dialog.textContent).toContain(
      'The car goes back to bidding. This removes its purchase price of $8,500.00, purchase date' +
        ' of Mar 3, 2026 and listed date of Mar 10, 2026. Its other details stay, including the' +
        ' max bid.',
    )
    replies['GET /api/cars/1'] = () => jsonResponse(200, bidding)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo the win' }))

    expect(await screen.findByRole('button', { name: 'I won it' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Didn’t get it' })).toBeDefined()
    expect(await entries('More')).not.toContain('Undo the win')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getAllByRole('status').at(-1)?.textContent).toBe('Win undone. Back to bidding.')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'I won it' }))
    expect(screen.getByRole('dialog', { name: 'I won it' })).toBeDefined()
    expect(screen.getByLabelText('Winning bid')).toBeDefined()
  })

  it('names only the purchase of a car that was not listed', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () =>
        jsonResponse(
          200,
          makeCar({ stage: 'repair', purchase_price_cents: 850000, purchase_date: '2026-03-03' }),
        ),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
    })
    open('/cars/1')

    await choose('More', 'Undo the win')

    expect(screen.getByRole('dialog', { name: 'Undo the win?' }).textContent).toContain(
      'This removes its purchase price of $8,500.00 and purchase date of Mar 3, 2026.',
    )
  })

  it.each([
    [
      'and is not listed',
      { stage: 'bought' as const, listed_date: null },
      ', purchase date of Mar 3, 2026 and pickup deadline of Mar 6, 2026.',
    ],
    [
      'and is listed',
      { stage: 'listed' as const, listed_date: '2026-03-10' },
      ', purchase date of Mar 3, 2026, pickup deadline of Mar 6, 2026 and listed date of' +
        ' Mar 10, 2026.',
    ],
  ])('names the pickup deadline too for a car that has one %s', async (_, fields, removed) => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () =>
        jsonResponse(
          200,
          makeCar({
            ...fields,
            purchase_price_cents: 850000,
            purchase_date: '2026-03-03',
            pickup_deadline: '2026-03-06',
          }),
        ),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
    })
    open('/cars/1')

    await choose('More', 'Undo the win')

    expect(screen.getByRole('dialog', { name: 'Undo the win?' }).textContent).toContain(
      `This removes its purchase price of $8,500.00${removed}` +
        ' Its other details stay, including the max bid.',
    )
  })

  it('says what is in the way of undoing a win, and changes nothing', async () => {
    const refusal = 'This car has 2 expenses. Delete them first.'
    const bought = makeCar({
      stage: 'bought',
      purchase_price_cents: 850000,
      purchase_date: '2026-03-03',
    })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, bought),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, brakePads),
      'DELETE /api/cars/1/purchase': () => jsonResponse(409, { detail: refusal }),
    })
    open('/cars/1')

    await choose('More', 'Undo the win')
    const dialog = screen.getByRole('dialog', { name: 'Undo the win?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo the win' }))

    expect(await within(dialog).findByText(refusal)).toBeDefined()
    expect(screen.getByRole('button', { name: 'It’s on its way' })).toBeDefined()
  })

  it('offers to undo a win only for a car won and not sold', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
    }
    stubApi(replies)
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'I won it' })).toBeDefined()
    expect(await entries('More')).toEqual(['Edit', 'Move to another stage', 'Delete car'])

    cleanup()
    replies['GET /api/cars/1'] = () => jsonResponse(200, makeCar({ stage: 'lost' }))
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'Bid on it again' })).toBeDefined()
    expect(await entries('More')).toEqual(['Edit', 'Delete car'])
  })
})

describe('selling a car', () => {
  const listed = makeCar({
    stage: 'listed',
    stage_date: '2026-11-20',
    purchase_price_cents: 900000,
    purchase_date: '2026-11-01',
    asking_price_cents: 1200000,
    listed_date: '2026-11-20',
  })
  const sold = makeCar({
    ...listed,
    stage: 'sold',
    stage_date: '2026-12-01',
    sale_price_cents: 1150000,
    sale_date: '2026-12-01',
    buyer_name: 'Sam Rivera',
  })
  const results = () => screen.getByRole('region', { name: /^(Result|Cost so far)$/ })
  const estimate = (sheet: HTMLElement) => sheet.querySelector('.sale-estimate')?.textContent
  const outcome = (sheet: HTMLElement) => sheet.querySelector('.sale-outcome')?.textContent

  it('records a profit, worked out by the API for the price and fees typed', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, listed),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      // No loan on the car.
      [`GET /api/cars/1/payoffs?date=${today()}`]: () =>
        jsonResponse(200, { date: today(), payoffs: [], total_cents: 0 }),
      // $50.00 of a cost dated today comes off the cash left.
      [saleAtRequest(1150000, today())]: () =>
        jsonResponse(200, makeSaleAt(1150000, [150000, 1500, 1145000])),
      [saleAtRequest(1150000, today(), 30000)]: () =>
        jsonResponse(200, makeSaleAt(1150000, [120000, 1165, 1115000])),
      'POST /api/cars/1/sale': () => jsonResponse(200, sold),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    expect(within(sheet).getByText(/Leave out sales tax and tag or title money/)).toBeDefined()
    type('Sale price', '11,500')
    await waitFor(() => {
      expect(outcome(sheet)).toBe('Profit +$1,500.00Return 15%Cash left $11,450.00')
    })
    type('Selling fees', '300')
    // Not the old figures while the new ones are worked out.
    expect(outcome(sheet)).toBe('Working it out…')
    await waitFor(() => {
      expect(outcome(sheet)).toBe('Profit +$1,200.00Return 11.65%Cash left $11,150.00')
    })
    type('Buyer', 'Sam Rivera')

    replies['GET /api/cars/1'] = () => jsonResponse(200, sold)
    replies['GET /api/cars/1/results'] = () =>
      jsonResponse(
        200,
        makeResults({
          total_cost_cents: 1030000,
          cost_groups: makeResults().cost_groups.map((group) =>
            group.group === 'selling' ? { ...group, total_cents: 30000 } : group,
          ),
          break_even_cents: 1030000,
          profit_cents: 120000,
          return_basis_points: 1165,
          money_tied_up_cents: null,
        }),
      )
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))

    await waitFor(() => {
      expect(results().textContent).toContain('Profit+$1,200.00')
    })
    const text = results().textContent
    expect(text).toContain('Sale price$11,500.00')
    expect(text).toContain('Purchase price$9,000.00Repairs$1,000.00Selling$300.00')
    expect(text).toContain('Return 11.65%')
    expect(text).toContain('Total cost$10,300.00Days held30 days')
    expect(text).not.toContain('Shipping')
    // The profit comes first, above the list of expenses.
    const costs = screen.getByRole('region', { name: 'Expenses' })
    expect(results().compareDocumentPosition(costs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toEqual({
      sale_price_cents: 1150000,
      sale_date: today(),
      buyer_name: 'Sam Rivera',
      selling_fees_cents: 30000,
      // No loan was offered to pay off.
      pay_off_loans: false,
    })
  })

  it('does not ask again for selling fees that are already recorded', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, listed),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () =>
        jsonResponse(200, {
          expenses: [makeExpense({ category: 'selling_fees', amount_cents: 30000 })],
          categories: [{ category: 'selling_fees', total_cents: 30000 }],
          spent_cents: 30000,
          refunded_cents: 0,
          total_cents: 30000,
        }),
    })
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))

    expect(
      await screen.findByText(
        '$300.00 in selling fees is already recorded and counted in the cost. Add only new ones.',
      ),
    ).toBeDefined()
    expect(screen.getByLabelText('Selling fees')).toHaveProperty('value', '')
  })

  it('edits a sale into a loss', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, sold),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      'GET /api/cars/1/results': () =>
        jsonResponse(
          200,
          makeResults({ profit_cents: 150000, return_basis_points: 1500, money_tied_up_cents: null }),
        ),
      'PATCH /api/cars/1/sale': () => jsonResponse(200, { ...sold, sale_price_cents: 950000 }),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Edit sale' }))
    const sheet = screen.getByRole('dialog', { name: 'Edit sale' })
    expect(screen.getByLabelText('Sale price')).toHaveProperty('value', '11,500.00')
    expect(screen.getByLabelText('Sale date')).toHaveProperty('value', '2026-12-01')
    expect(screen.getByLabelText('Buyer')).toHaveProperty('value', 'Sam Rivera')
    expect(within(sheet).queryByLabelText('Selling fees')).toBeNull()
    type('Sale price', '9,500')
    await waitFor(() => {
      expect(estimate(sheet)).toBe('Loss −\u2060$500.00, return −5%on a total cost of $10,000.00')
    })

    replies['GET /api/cars/1'] = () => jsonResponse(200, { ...sold, sale_price_cents: 950000 })
    replies['GET /api/cars/1/results'] = () =>
      jsonResponse(
        200,
        makeResults({ profit_cents: -50000, return_basis_points: -500, money_tied_up_cents: null }),
      )
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(results().textContent).toContain('Loss−\u2060$500.00')
    })
    expect(results().textContent).toContain('Return −5%')
    expect(sentBody(fetchMock, 'PATCH /api/cars/1/sale')).toEqual({
      sale_price_cents: 950000,
      sale_date: '2026-12-01',
      buyer_name: 'Sam Rivera',
    })
  })

  it('undoes a sale, back to the cost so far', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, sold),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      'GET /api/cars/1/results': () =>
        jsonResponse(
          200,
          makeResults({ profit_cents: 150000, return_basis_points: 1500, money_tied_up_cents: null }),
        ),
      'DELETE /api/cars/1/sale': () => jsonResponse(200, listed),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    await choose('More', 'Undo sale')
    const dialog = screen.getByRole('dialog', { name: 'Undo this sale?' })
    expect(dialog.textContent).toContain('Its expenses stay, selling fees included.')
    replies['GET /api/cars/1'] = () => jsonResponse(200, listed)
    replies['GET /api/cars/1/results'] = () => jsonResponse(200, makeResults({ days_held: 58 }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo sale' }))

    expect(await screen.findByRole('heading', { name: 'Cost so far' })).toBeDefined()
    await waitFor(() => {
      expect(results().textContent).toBe(
        'Cost so farPurchase price$9,000.00Repairs$1,000.00Total cost so far$10,000.00' +
          'Break-even price$10,000.00Days held58 days',
      )
    })
    expect(screen.getByRole('button', { name: 'Mark as sold' })).toBeDefined()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
  })

  it('gives the focus to the title once the car is sold, as it has no next step', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, listed),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      'GET /api/loans': () => jsonResponse(200, loanList()),
      [`GET /api/cars/1/payoffs?date=${today()}`]: () =>
        jsonResponse(200, { date: today(), payoffs: [], total_cents: 0 }),
      'POST /api/cars/1/sale': () => jsonResponse(200, sold),
    }
    stubApi(replies)
    open('/cars/1')
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    type('Sale price', '11,500')
    const button = within(sheet).getByRole('button', { name: 'Mark as sold' })
    await waitFor(() => {
      expect(button).toHaveProperty('disabled', false)
    })
    button.focus()

    replies['GET /api/cars/1'] = () => jsonResponse(200, sold)
    replies['GET /api/cars/1/results'] = () => jsonResponse(200, makeResults({ profit_cents: 1 }))
    fireEvent.click(button)

    expect(await screen.findByRole('heading', { name: 'Result' })).toBeDefined()
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 1, name: '2018 Toyota Camry' }),
      )
    })
  })

  it('gives the focus to the main button of the next step once the sale is undone', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, sold),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults({ profit_cents: 150000 })),
      'GET /api/loans': () => jsonResponse(200, loanList()),
      'DELETE /api/cars/1/sale': () => jsonResponse(200, { ...listed, deleted_payoffs: [] }),
    }
    stubApi(replies)
    open('/cars/1')
    await choose('More', 'Undo sale')
    const dialog = screen.getByRole('dialog', { name: 'Undo this sale?' })
    const confirm = within(dialog).getByRole('button', { name: 'Undo sale' })
    confirm.focus()

    replies['GET /api/cars/1'] = () => jsonResponse(200, listed)
    replies['GET /api/cars/1/results'] = () => jsonResponse(200, makeResults())
    fireEvent.click(confirm)

    const main = await screen.findByRole('button', { name: 'Mark as sold' })
    await waitFor(() => {
      expect(document.activeElement).toBe(main)
    })
  })
})

describe('the costs of a car', () => {
  const repair = makeCar({
    stage: 'repair',
    purchase_price_cents: 720000,
    purchase_date: '2026-11-20',
  })

  /** The car page with these expenses. Change replies['GET /api/cars/1/expenses'] between steps. */
  function openCosts(expenses: ExpenseList) {
    const replies: Record<string, () => Response | Promise<Response>> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, repair),
      'GET /api/cars/1/expenses': () => jsonResponse(200, expenses),
      'GET /api/expenses/suggestions': () =>
        jsonResponse(200, { vendors: ['AutoZone', 'Copart'], descriptions: ['Brake pads'] }),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')
    return { replies, fetchMock }
  }

  const costs = () => screen.getByRole('region', { name: 'Expenses' })

  it('adds an expense, and the total updates', async () => {
    const { replies, fetchMock } = openCosts(noExpenses)

    expect(await screen.findByText('No expenses yet')).toBeDefined()
    expect(costs().textContent).toContain('Expenses so far$0.00')
    fireEvent.click(screen.getByRole('button', { name: 'Add expense' }))
    const sheet = screen.getByRole('dialog', { name: 'Add expense' })
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Amount'))
    })
    expect(within(sheet).getByLabelText('Date')).toHaveProperty('value', today())
    // What was typed before is offered.
    const vendors = screen.getByLabelText('Vendor').getAttribute('list') ?? ''
    expect(
      await waitFor(() => {
        const options = document.getElementById(vendors)?.querySelectorAll('option') ?? []
        expect(options).toHaveLength(2)
        return [...options].map((option) => option.value)
      }),
    ).toEqual(['AutoZone', 'Copart'])

    type('Amount', '45')
    type('Category', 'parts')
    type('Description', 'Brake pads')
    type('Vendor', 'AutoZone')
    type('Date', '2026-12-01')
    replies['POST /api/cars/1/expenses'] = () => jsonResponse(201, makeExpense())
    replies['GET /api/cars/1/expenses'] = () => jsonResponse(200, brakePads)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('button', { name: /Brake pads/ })).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getAllByRole('status').at(-1)?.textContent).toBe('Added $45.00 for parts')
    expect(costs().textContent).toContain('Expenses so far$45.00')
    expect(costs().textContent).toContain('Parts$45.00')
    expect(sentBody(fetchMock, 'POST /api/cars/1/expenses')).toEqual({
      date: '2026-12-01',
      category: 'parts',
      description: 'Brake pads',
      vendor: 'AutoZone',
      amount_cents: 4500,
      is_refund: false,
    })
  })

  it('keeps the date and vendor for the next expense', async () => {
    const { replies, fetchMock } = openCosts(noExpenses)

    fireEvent.click(await screen.findByRole('button', { name: 'Add expense' }))
    const sheet = screen.getByRole('dialog', { name: 'Add expense' })
    type('Amount', '45')
    type('Category', 'parts')
    type('Description', 'Brake pads')
    type('Vendor', 'AutoZone')
    type('Date', '2026-12-01')
    replies['POST /api/cars/1/expenses'] = () => jsonResponse(201, makeExpense())
    replies['GET /api/cars/1/expenses'] = () => jsonResponse(200, brakePads)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save and add another' }))

    expect(await within(sheet).findByText('Added $45.00 for parts.')).toBeDefined()
    await waitFor(() => {
      expect(costs().textContent).toContain('Expenses so far$45.00')
    })
    expect(screen.getByLabelText('Amount')).toHaveProperty('value', '')
    expect(screen.getByLabelText('Category')).toHaveProperty('value', '')
    expect(screen.getByLabelText('Description')).toHaveProperty('value', '')
    expect(screen.getByLabelText('Vendor')).toHaveProperty('value', 'AutoZone')
    expect(screen.getByLabelText('Date')).toHaveProperty('value', '2026-12-01')
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Amount'))
    })

    type('Amount', '30')
    type('Category', 'labor')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save and add another' }))

    expect(await within(sheet).findByText('Added $30.00 for labor.')).toBeDefined()
    expect(sentBody(fetchMock, 'POST /api/cars/1/expenses')).toEqual({
      date: '2026-12-01',
      category: 'labor',
      description: '',
      vendor: 'AutoZone',
      amount_cents: 3000,
      is_refund: false,
    })
  })

  it('shows a refund as one, and takes it off the total', async () => {
    const { replies, fetchMock } = openCosts(brakePads)

    fireEvent.click(await screen.findByRole('button', { name: 'Add expense' }))
    const sheet = screen.getByRole('dialog', { name: 'Add expense' })
    type('Amount', '20')
    type('Category', 'parts')
    type('Description', 'Old alternator')
    fireEvent.click(screen.getByLabelText('This is a refund'))
    const refund = makeExpense({
      id: 2,
      date: today(),
      description: 'Old alternator',
      vendor: null,
      amount_cents: 2000,
      is_refund: true,
    })
    replies['POST /api/cars/1/expenses'] = () => jsonResponse(201, refund)
    replies['GET /api/cars/1/expenses'] = () =>
      jsonResponse(200, {
        expenses: [refund, makeExpense()],
        categories: [{ category: 'parts', total_cents: 2500 }],
        spent_cents: 4500,
        refunded_cents: 2000,
        total_cents: 2500,
      })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    const row = await screen.findByRole('button', { name: /Old alternator/ })
    expect(row.textContent).toContain('−\u2060$20.00')
    expect(row.textContent).toContain('Refund')
    expect(screen.getByRole('button', { name: /Brake pads/ }).textContent).not.toContain('Refund')
    expect(costs().textContent).toContain('Expenses so far$25.00$45.00 spent, $20.00 back')
    expect(sentBody(fetchMock, 'POST /api/cars/1/expenses')).toMatchObject({
      amount_cents: 2000,
      is_refund: true,
    })
  })

  it('edits an expense', async () => {
    const { replies, fetchMock } = openCosts(brakePads)

    fireEvent.click(await screen.findByRole('button', { name: /Brake pads/ }))
    const sheet = screen.getByRole('dialog', { name: 'Edit expense' })
    expect(screen.getByLabelText('Amount')).toHaveProperty('value', '45.00')
    expect(screen.getByLabelText('Vendor')).toHaveProperty('value', 'AutoZone')
    expect(within(sheet).queryByRole('button', { name: 'Save and add another' })).toBeNull()
    type('Amount', '54')
    const edited = makeExpense({ amount_cents: 5400 })
    replies['PATCH /api/expenses/1'] = () => jsonResponse(200, edited)
    replies['GET /api/cars/1/expenses'] = () =>
      jsonResponse(200, {
        ...brakePads,
        expenses: [edited],
        categories: [{ category: 'parts', total_cents: 5400 }],
        spent_cents: 5400,
        total_cents: 5400,
      })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Saved the expense')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => {
      expect(costs().textContent).toContain('Expenses so far$54.00')
    })
    expect(sentBody(fetchMock, 'PATCH /api/expenses/1')).toEqual({
      date: '2026-12-01',
      category: 'parts',
      description: 'Brake pads',
      vendor: 'AutoZone',
      amount_cents: 5400,
      is_refund: false,
    })
  })

  it('deletes an expense, and Undo adds it back', async () => {
    const { replies, fetchMock } = openCosts(brakePads)

    fireEvent.click(await screen.findByRole('button', { name: /Brake pads/ }))
    replies['DELETE /api/expenses/1'] = () => new Response(null, { status: 204 })
    replies['GET /api/cars/1/expenses'] = () => jsonResponse(200, noExpenses)
    fireEvent.click(screen.getByRole('button', { name: 'Delete expense' }))

    expect(await screen.findByText('No expenses yet')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(costs().textContent).toContain('Expenses so far$0.00')
    expect(document.querySelector('.toast-area')?.textContent).toContain('Deleted the expense')

    replies['POST /api/cars/1/expenses'] = () => jsonResponse(201, makeExpense({ id: 2 }))
    replies['GET /api/cars/1/expenses'] = () => jsonResponse(200, brakePads)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByRole('button', { name: /Brake pads/ })).toBeDefined()
    expect(costs().textContent).toContain('Expenses so far$45.00')
    expect(sentBody(fetchMock, 'POST /api/cars/1/expenses')).toEqual({
      date: '2026-12-01',
      category: 'parts',
      description: 'Brake pads',
      vendor: 'AutoZone',
      amount_cents: 4500,
      is_refund: false,
    })
  })

  it('keeps the focus on Save when adding an expense fails', async () => {
    const { replies } = openCosts(noExpenses)
    fireEvent.click(await screen.findByRole('button', { name: 'Add expense' }))
    const sheet = screen.getByRole('dialog', { name: 'Add expense' })
    type('Amount', '45')
    fireEvent.change(within(sheet).getByLabelText('Category'), { target: { value: 'parts' } })
    replies['POST /api/cars/1/expenses'] = () => Promise.reject(new TypeError('Failed to fetch'))
    const button = within(sheet).getByRole('button', { name: 'Save' })
    button.focus()

    fireEvent.click(button)
    // A disabled button would lose the focus to the top of the page while it waits.
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button).toHaveProperty('disabled', false)

    expect((await within(sheet).findByRole('alert')).textContent).toContain('Not saved')
    expect(document.activeElement).toBe(button)
    expect(screen.getByLabelText('Amount')).toHaveProperty('value', '45.00')
  })

  it('keeps the focus on Delete expense when deleting fails, and sends once', async () => {
    const { replies, fetchMock } = openCosts(brakePads)
    fireEvent.click(await screen.findByRole('button', { name: /Brake pads/ }))
    let fail: (error: Error) => void = () => undefined
    replies['DELETE /api/expenses/1'] = () =>
      new Promise<Response>((_, reject) => {
        fail = reject
      })
    const button = screen.getByRole('button', { name: 'Delete expense' })
    button.focus()

    fireEvent.click(button)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
    })
    fail(new TypeError('Failed to fetch'))

    const sheet = screen.getByRole('dialog', { name: 'Edit expense' })
    expect((await within(sheet).findByRole('alert')).textContent).toContain('Not deleted')
    expect(document.activeElement).toBe(button)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
  })

  it('gives the focus to Add expense once an expense is deleted', async () => {
    const { replies } = openCosts(brakePads)
    fireEvent.click(await screen.findByRole('button', { name: /Brake pads/ }))
    replies['DELETE /api/expenses/1'] = () => new Response(null, { status: 204 })
    replies['GET /api/cars/1/expenses'] = () => jsonResponse(200, noExpenses)
    const button = screen.getByRole('button', { name: 'Delete expense' })
    button.focus()

    fireEvent.click(button)

    expect(await screen.findByText('No expenses yet')).toBeDefined()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add expense' }))
  })

  it('never breaks a date over two lines', async () => {
    openCosts(brakePads)

    const row = await screen.findByRole('button', { name: /Brake pads/ })
    expect(row.querySelector('.day')?.textContent).toBe('Dec 1, 2026')
    expect(row.textContent).toContain('AutoZone · Dec 1, 2026')
    expect(indexCss).toMatch(/\.day \{\s*white-space: nowrap;/)
  })

  it('are not shown for a car that was not bought', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
    })
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'I won it' })).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Expenses' })).toBeNull()
  })
})

/** A phone, or a screen 900px wide or more. `cross` moves to the other one, as turning a tablet. */
function screenWidth(desk: boolean) {
  let wide = desk
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return wide && query === '(min-width: 56.25rem)'
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
  return {
    cross() {
      wide = !wide
      act(() => {
        for (const listener of listeners) listener()
      })
    },
  }
}

/**
 * Whether the browser counts focus on this element as from the keyboard (`:focus-visible`) or from
 * a pointer. jsdom does not tell them apart.
 */
function focusFrom(element: HTMLElement, source: 'keyboard' | 'pointer') {
  const matches = element.matches.bind(element)
  vi.spyOn(element, 'matches').mockImplementation((selector: string) =>
    selector === ':focus-visible' ? source === 'keyboard' : matches(selector),
  )
}

/** "2026-12-29" for 1. */
function daysAgo(days: number) {
  const date = new Date(`${today()}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

/** One car in each stage, in an order the API could give. */
const everyStage = () => [
  makeCar({
    id: 7,
    make: 'Kia',
    model: 'Forte',
    stage: 'lost',
    stage_date: '2026-12-12',
    lost_sold_for_cents: 845000,
  }),
  makeCar({
    id: 6,
    make: 'Chevrolet',
    model: 'Malibu',
    stage: 'sold',
    stage_date: '2026-11-20',
    sale_date: '2026-11-18',
    sale_price_cents: 760000,
  }),
  makeCar({
    id: 4,
    make: 'Ford',
    model: 'F-150',
    stage: 'repair',
    stage_date: daysAgo(48),
    purchase_price_cents: 999999999,
  }),
  makeCar({ id: 1, make: 'Honda', model: 'Civic', auction_date: '2027-01-06' }),
  makeCar({
    id: 5,
    make: 'Nissan',
    model: 'Altima',
    stage: 'listed',
    stage_date: daysAgo(1),
    asking_price_cents: 1090000,
    purchase_price_cents: 900000,
  }),
  makeCar({
    id: 2,
    make: 'Toyota',
    model: 'RAV4',
    stage: 'bought',
    stage_date: daysAgo(10),
    purchase_price_cents: 1140000,
  }),
  makeCar({
    id: 3,
    make: 'Subaru',
    model: 'Outback',
    stage: 'shipping',
    stage_date: today(),
    purchase_price_cents: 1200000,
  }),
]

function openList(cars: unknown[] = everyStage(), path = '/cars') {
  const replies: Record<string, () => Response> = {
    'GET /api/auth/me': loggedIn,
    'GET /api/cars': () => jsonResponse(200, cars),
  }
  const fetchMock = stubApi(replies)
  open(path)
  return { replies, fetchMock }
}

const rowsOf = (region: HTMLElement) =>
  within(region)
    .getAllByRole('link')
    .map((link) => link.textContent)

describe('the cars list', () => {
  beforeEach(() => {
    screenWidth(false)
  })

  it('has the cars in progress, then the sold and lost ones, each in stage order', async () => {
    openList()

    const inProgress = await screen.findByRole('region', { name: 'In progress 5' })
    expect(rowsOf(inProgress)).toEqual([
      '2018 Honda CivicBiddingAuction Jan 6, 2027Max bid $6,000.00',
      '2018 Toyota RAV4Bought10 daysPaid $11,400.00',
      '2018 Subaru OutbackShippingless than a dayPaid $12,000.00',
      '2018 Ford F-150Repair48 daysPaid $9,999,999.99',
      '2018 Nissan AltimaListed1 dayAsking $10,900.00',
    ])
    expect(rowsOf(screen.getByRole('region', { name: 'Sold and lost 2' }))).toEqual([
      '2018 Chevrolet MalibuSoldNov 18, 2026Sold for $7,600.00',
      '2018 Kia ForteLostDec 12, 2026Went for $8,450.00',
    ])
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'In progress 5',
      'Sold and lost 2',
    ])
  })

  it('keeps the order of the API within a stage, and leaves out an empty group', async () => {
    openList([
      makeCar({ id: 2, make: 'Honda', model: 'Accord', stage: 'repair' }),
      makeCar({ id: 1, make: 'Ford', model: 'Focus', stage: 'repair' }),
    ])

    const inProgress = await screen.findByRole('region', { name: 'In progress 2' })
    expect(rowsOf(inProgress).map((row) => row.split('Repair')[0])).toEqual([
      '2018 Honda Accord',
      '2018 Ford Focus',
    ])
    expect(screen.queryByRole('region', { name: /Sold and lost/ })).toBeNull()
  })

  it('shows no amount for a car without a price', async () => {
    openList([makeCar({ max_bid_cents: null, stage_date: today() })])

    const row = await screen.findByRole('link', { name: /Camry/ })
    expect(row.textContent).toBe('2018 Toyota CamryBiddingless than a day')
  })

  it('filters by stage in the address, and pressing the chosen one again shows all', async () => {
    openList()

    const filters = await screen.findByRole('group', { name: 'Show stage' })
    expect(within(filters).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All 7',
      'Bidding 1',
      'Bought 1',
      'Shipping 1',
      'Repair 1',
      'Listed 1',
      'Sold 1',
      'Lost 1',
    ])
    // Each stage has its mark before the name.
    const repair = within(filters).getByRole('button', { name: 'Repair 1' })
    expect(repair.firstElementChild?.className).toBe('stage-badge stage-badge--repair')

    const pressed = (name: string) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed')
    fireEvent.click(repair)
    expect(window.location.search).toBe('?stage=repair')
    expect(pressed('Repair 1')).toBe('true')
    expect(pressed('All 7')).toBe('false')
    expect(rowsOf(screen.getByRole('region', { name: 'In progress 1' }))).toHaveLength(1)
    expect(screen.queryByRole('region', { name: /Sold and lost/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Repair 1' }))
    expect(window.location.search).toBe('')
    expect(screen.getByRole('region', { name: 'In progress 5' })).toBeDefined()
  })

  it('brings a whole filter and its focus ring into view for the keyboard', async () => {
    openList()

    const repair = await screen.findByRole('button', { name: 'Repair 1' })
    focusFrom(repair, 'keyboard')
    const scroll = vi.spyOn(repair, 'scrollIntoView')
    repair.focus()

    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
  })

  it('does not move the filters under a tap or a click, so the press counts', async () => {
    openList()

    const repair = await screen.findByRole('button', { name: 'Repair 1' })
    focusFrom(repair, 'pointer')
    const scroll = vi.spyOn(repair, 'scrollIntoView')
    // A press gives the focus when it starts, before the click at its end.
    fireEvent.pointerDown(repair)
    fireEvent.mouseDown(repair)
    repair.focus()
    fireEvent.pointerUp(repair)
    fireEvent.mouseUp(repair)
    fireEvent.click(repair)

    expect(scroll).not.toHaveBeenCalled()
    expect(repair.getAttribute('aria-pressed')).toBe('true')
    expect(window.location.search).toBe('?stage=repair')
  })

  it('keeps a chosen stage without cars, and says so', async () => {
    openList([makeCar()], '/cars?stage=sold')

    expect(await screen.findByText('No cars in this stage')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Sold 0' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('searches with the address, and says when nothing matches', async () => {
    const { replies, fetchMock } = openList()
    Object.assign(replies, { 'GET /api/cars?q=zzz': () => jsonResponse(200, []) })

    await screen.findByRole('region', { name: 'In progress 5' })
    type('Search cars', 'zzz')

    expect(await screen.findByText('No cars match your search')).toBeDefined()
    expect(window.location.search).toBe('?q=zzz')
    expect(fetchMock.mock.calls.some(([path]) => path === '/api/cars?q=zzz')).toBe(true)
    expect(screen.getByRole('button', { name: 'All 0' })).toBeDefined()
  })

  it('says when there are no cars yet', async () => {
    openList([])

    expect(await screen.findByText('No cars yet')).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Show stage' })).toBeNull()
  })

  it.each([
    ['a phone', false],
    ['a desk', true],
  ])('has one list, one Add car and one Bid calculator on %s', async (_, desk) => {
    screenWidth(desk)
    openList()

    await screen.findByRole('link', { name: /Honda Civic/ })
    const add = screen.getByRole('link', { name: 'Add car' })
    const bid = screen.getByRole('link', { name: 'Bid calculator' })
    expect(screen.getAllByRole('link', { name: 'Add car' })).toHaveLength(1)
    expect(screen.getAllByRole('link', { name: 'Bid calculator' })).toHaveLength(1)
    expect(add.closest('header')).not.toBeNull()
    expect(screen.queryAllByRole('table')).toHaveLength(desk ? 1 : 0)
    expect(screen.queryAllByRole('list')).toHaveLength(desk ? 0 : 2)
    expect(screen.getAllByRole('link', { name: /Honda Civic/ })).toHaveLength(1)
    // The keyboard meets them where they are seen: beside Add car at a desk, under the filters
    // on a phone.
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(bid.closest('header')).toBe(desk ? add.closest('header') : null)
    expect(follows(add, bid)).toBe(true)
    expect(follows(screen.getByRole('group', { name: 'Show stage' }), bid)).toBe(!desk)
  })

  it('keeps the search, the filter and the focus when the screen crosses 900px', async () => {
    const width = screenWidth(false)
    const { replies } = openList(everyStage(), '/cars?stage=repair')
    Object.assign(replies, { 'GET /api/cars?q=ford': () => jsonResponse(200, everyStage()) })

    await screen.findByRole('region', { name: 'In progress 1' })
    const search = screen.getByLabelText('Search cars')
    search.focus()
    type('Search cars', 'ford')
    width.cross()

    expect(await screen.findByRole('table')).toBeDefined()
    expect(screen.getByLabelText('Search cars')).toBe(search)
    expect(document.activeElement).toBe(search)
    expect(search).toHaveProperty('value', 'ford')
    const repair = screen.getByRole('button', { name: 'Repair 1' })
    expect(repair.getAttribute('aria-pressed')).toBe('true')

    width.cross()
    expect(screen.queryByRole('table')).toBeNull()
    expect(document.activeElement).toBe(search)
    expect(search).toHaveProperty('value', 'ford')
  })
})

describe('the cars table at a desk', () => {
  /** What a screen reader says about a cell: its column, its group and its car. */
  const headersOf = (cell: Element) =>
    (cell.getAttribute('headers') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)

  it('has a header for each column, a row of each group, and the next step', async () => {
    screenWidth(true)
    openList()

    const table = await screen.findByRole('table')
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Car',
      'Stage',
      'Timing',
      'Amount',
      'Next step',
    ])
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        [...row.querySelectorAll('th, td')].map((cell) => cell.textContent).join(' | '),
      )
    expect(rows).toEqual([
      'In progress 5',
      '2018 Honda Civic | Bidding | Auction Jan 6, 2027 | Max bid $6,000.00 | I won it',
      '2018 Toyota RAV4 | Bought | 10 days in stage | Paid $11,400.00 | It’s on its way',
      '2018 Subaru Outback | Shipping | less than a day in stage | Paid $12,000.00 | It arrived',
      '2018 Ford F-150 | Repair | 48 days in stage | Paid $9,999,999.99 | List it',
      '2018 Nissan Altima | Listed | 1 day in stage | Asking $10,900.00 | Mark as sold',
      'Sold and lost 2',
      '2018 Chevrolet Malibu | Sold | Sold Nov 18, 2026 | Sold for $7,600.00 | ',
      '2018 Kia Forte | Lost | Lost Dec 12, 2026 | Went for $8,450.00 | ',
    ])

    // The car's name is the only link in a row, and it opens the car.
    const ford = within(table).getByRole('rowheader', { name: '2018 Ford F-150' })
    const row = ford.closest('tr')
    if (!row) throw new Error('No row')
    expect(within(row).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/cars/4',
    ])
    expect(headersOf(ford)).toEqual(['Car', 'In progress 5'])
    expect([...row.querySelectorAll('td')].map(headersOf)).toEqual(
      ['Stage', 'Timing', 'Amount', 'Next step'].map((column) => [
        column,
        'In progress 5',
        '2018 Ford F-150',
      ]),
    )
    const kia = within(table).getByRole('rowheader', { name: '2018 Kia Forte' })
    expect(headersOf(kia)).toEqual(['Car', 'Sold and lost 2'])
  })

  it('shows no amount for a car without a price', async () => {
    screenWidth(true)
    openList([makeCar({ max_bid_cents: null, stage_date: today() })])

    const name = await screen.findByRole('rowheader', { name: '2018 Toyota Camry' })
    expect(
      [...(name.closest('tr')?.querySelectorAll('td') ?? [])].map((cell) => cell.textContent),
    ).toEqual(['Bidding', 'less than a day in stage', '', 'I won it'])
  })
})

describe('editing a car', () => {
  it('shows an error at its field, keeps what was typed, and saves the same fields', async () => {
    const car = makeCar({
      stage: 'repair',
      trim: 'SE',
      purchase_price_cents: 720000,
      purchase_date: '2026-12-01',
    })
    const replies: Record<string, () => Response> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, car),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      'PATCH /api/cars/1': () =>
        jsonResponse(422, {
          detail: [{ loc: ['body', 'year'], msg: 'Value error, Must be from 1900 to 2027' }],
        }),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1/edit')

    expect(
      await screen.findByRole('heading', { level: 2, name: '2018 Toyota Camry SE' }),
    ).toBeDefined()
    type('Year', '2208')
    type('Color', 'Blue')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Must be from 1900 to 2027')).toBeDefined()
    expect(document.activeElement).toBe(screen.getByLabelText('Year'))
    expect(screen.getByLabelText('Year')).toHaveProperty('value', '2208')
    expect(screen.getByLabelText('Color')).toHaveProperty('value', 'Blue')

    replies['PATCH /api/cars/1'] = () => jsonResponse(200, { ...car, color: 'Blue' })
    type('Year', '2018')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(window.location.pathname).toBe('/cars/1')
    })
    expect(sentBody(fetchMock, 'PATCH /api/cars/1')).toEqual({
      year: 2018,
      make: 'Toyota',
      model: 'Camry',
      trim: 'SE',
      vin: '',
      color: 'Blue',
      mileage: null,
      body_type: '',
      title_type: null,
      auction_source: '',
      lot_number: '',
      location: '',
      link: '',
      auction_date: null,
      max_bid_cents: 600000,
      pickup_deadline: null,
      damage_notes: '',
      purchase_price_cents: 720000,
      purchase_date: '2026-12-01',
      asking_price_cents: null,
      listed_date: null,
      listed_where: '',
    })
  })

  it.each(['bidding', 'bought', 'sold', 'lost'] as const)(
    'sets and clears the pickup deadline of a car in %s',
    async (stage) => {
      const bought = stage === 'bought' || stage === 'sold'
      const car = makeCar({
        stage,
        pickup_deadline: '2027-01-03',
        ...(bought && { purchase_price_cents: 720000, purchase_date: '2026-12-01' }),
      })
      const fetchMock = stubApi({
        'GET /api/auth/me': loggedIn,
        'GET /api/cars/1': () => jsonResponse(200, car),
        'PATCH /api/cars/1': () =>
          jsonResponse(422, {
            detail: [{ loc: ['body', 'pickup_deadline'], msg: 'Value error, Must be in 2000 or later' }],
          }),
      })
      open('/cars/1/edit')

      const field = await screen.findByLabelText('Pickup deadline')
      expect(field).toHaveProperty('value', '2027-01-03')
      type('Pickup deadline', '1999-01-05')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByText('Must be in 2000 or later')).toBeDefined()
      expect(document.activeElement).toBe(field)
      expect(sentBody(fetchMock, 'PATCH /api/cars/1')).toMatchObject({
        pickup_deadline: '1999-01-05',
      })

      type('Pickup deadline', '')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(sentBody(fetchMock, 'PATCH /api/cars/1')).toMatchObject({ pickup_deadline: null })
      })
    },
  )
})

/** The first of these, which must be there. */
function first<T>(items: T[]): T {
  const [item] = items
  if (item === undefined) throw new Error('None found')
  return item
}

/** A loan as the API sends it: $10,000.00 for the car, with $865.00 overdue. */
function makeLoan(fields: Partial<LoanDetail> = {}): LoanDetail {
  const car = { id: 1, year: 2018, make: 'Toyota', model: 'Camry', trim: null, stage: 'repair' }
  return {
    id: 5,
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
    cars: [car],
    paid_cents: 0,
    paid_principal_cents: 0,
    paid_interest_cents: 0,
    paid_overpaid_cents: 0,
    balance_cents: 1000000,
    payoff_cents: 1011600,
    next_due: { date: '2027-01-01', amount_cents: 86500 },
    overdue_cents: 86500,
    progress_basis_points: 0,
    shares: [
      {
        car,
        principal_cents: 1000000,
        fees_cents: 0,
        balance_cents: 1000000,
        payoff_cents: 1011600,
        interest_cents: 11600,
        paid_cents: 0,
      },
    ],
    payments: [],
    ...fields,
  } as LoanDetail
}

/** The same loan for this car and a Civic, half each. */
function sharedLoan(fields: Partial<LoanDetail> = {}): LoanDetail {
  const loan = makeLoan(fields)
  const civic = { id: 2, year: 2017, make: 'Honda', model: 'Civic', trim: null, stage: 'repair' }
  const half = {
    principal_cents: 500000,
    fees_cents: 0,
    balance_cents: 500000,
    payoff_cents: 505800,
    interest_cents: 5800,
    paid_cents: 0,
  }
  return {
    ...loan,
    cars: [...loan.cars, civic],
    shares: [
      { ...half, car: loan.cars[0] },
      { ...half, car: civic },
    ],
  } as LoanDetail
}

const loanList = (...loans: LoanDetail[]) => ({
  loans: [...loans].reverse(),
  owed_cents: 0,
  due_this_month_cents: 0,
  interest_paid_this_year_cents: 0,
})

const repairCar = makeCar({
  stage: 'repair',
  stage_date: '2026-11-12',
  purchase_price_cents: 900000,
  purchase_date: '2026-11-01',
  auction_source: 'Copart',
})

/** The figures at the top, such as "Your max bid: $6,000.00", with the line under them. */
const figures = () =>
  [...document.querySelectorAll('.figure-strip__figure')].map((figure) => {
    const [label, ...lines] = [...figure.children].map((line) => line.textContent)
    return `${label ?? ''}: ${lines.join(' | ')}`
  })

/** What is in a menu, which is closed again. */
async function entries(menu: string) {
  const button = await findMenu(menu)
  fireEvent.click(button)
  const list = [...(button.nextElementSibling?.children ?? [])].map((entry) => entry.textContent)
  fireEvent.click(button)
  return list
}

/** The car page of a car, with its results, expenses and loans. */
function openCar(car = repairCar, loans: LoanDetail[] = [], results = makeResults()) {
  const replies: Record<string, () => Response | Promise<Response>> = {
    'GET /api/auth/me': loggedIn,
    'GET /api/cars/1': () => jsonResponse(200, car),
    'GET /api/cars/1/results': () => jsonResponse(200, results),
    'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
    // Without saved estimates, so Plan vs. actual is not there. plan.test.tsx covers it.
    'GET /api/cars/1/comparison': () => jsonResponse(200, { saved_estimates: false, groups: [] }),
    'GET /api/cars/1/offers': () => jsonResponse(200, { break_even_cents: null, offers: [] }),
    'GET /api/loans': () => jsonResponse(200, loanList(...loans)),
  }
  for (const loan of loans) {
    replies[`GET /api/loans/${String(loan.id)}`] = () => jsonResponse(200, loan)
  }
  const fetchMock = stubApi(replies)
  open('/cars/1')
  return { replies, fetchMock }
}

/** The parts of the page by where they stand: above both columns, then each column. */
function layout() {
  const name = (part: Element) =>
    part.getAttribute('aria-label') ??
    document.getElementById(part.getAttribute('aria-labelledby') ?? '')?.textContent ??
    part.querySelector('button')?.textContent
  const parts = (selector: string) => [...document.querySelectorAll(selector)].map(name)
  return {
    above: parts('.car > section'),
    left: parts('.car__column:first-child > section'),
    right: parts('.car__column:last-child > section'),
  }
}

const region = (name: string) => screen.getByRole('region', { name })

describe('the parts of the car page', () => {
  it('for a car in bidding: the notes and the bid, then details', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ location: 'Lot B' })),
    })
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'I won it' })).toBeDefined()
    // The photos go once the API has said that there are none and that adding is off.
    await waitFor(() => {
      expect(layout()).toEqual({
        above: [],
        left: ['Notes', 'Bid'],
        right: ['Details'],
      })
    })
    expect(document.querySelector('.page-band__name .day')?.textContent).toBe('Mar 2, 2026')
    // Not checked for a car that cannot be in a loan.
    expect(screen.queryByText(/overdue/)).toBeNull()
  })

  it('for a bought car: what needs attention above, the money and the work below', async () => {
    openCar(repairCar, [makeLoan()])

    expect(await screen.findByRole('button', { name: 'List it' })).toBeDefined()
    await waitFor(() => {
      expect(layout()).toEqual({
        above: ['Needs attention'],
        left: ['Notes', 'Offers', 'Cost so far', 'Expenses'],
        right: ['Loan', 'Paperwork', 'Details'],
      })
    })
  })

  it('for a sold car: the result first', async () => {
    const sold = makeCar({
      ...repairCar,
      stage: 'sold',
      sale_price_cents: 1150000,
      sale_date: '2026-12-01',
    })
    openCar(sold, [], makeResults({ profit_cents: 150000, return_basis_points: 1500 }))

    expect(await screen.findByRole('heading', { name: 'Result' })).toBeDefined()
    await waitFor(() => {
      expect(layout()).toEqual({
        above: [],
        left: ['Result', 'Notes', 'Expenses'],
        right: ['Loan', 'Paperwork', 'Details'],
      })
    })
  })

  it('for a lost car: the notes, then details', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ stage: 'lost', location: 'Lot B' })),
    })
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'Bid on it again' })).toBeDefined()
    // The photos go once the API has said that there are none and that adding is off.
    await waitFor(() => {
      expect(layout()).toEqual({
        above: [],
        left: ['Notes'],
        right: ['Details'],
      })
    })
  })

  it('has the title, the stage, the main button, and Edit and the other moves in More', async () => {
    openCar()

    expect(await screen.findByRole('button', { name: 'List it' })).toBeDefined()
    expect(screen.getByRole('heading', { level: 1, name: '2018 Toyota Camry' })).toBeDefined()
    expect(document.querySelector('.page-band__name')?.textContent).toMatch(
      /^2018 Toyota CamryRepair\d+ days in this stage$/,
    )
    const buttons = [...document.querySelectorAll('.page-band__actions .button')]
    expect(buttons.map((button) => button.textContent)).toEqual(['List it', 'Add', 'More'])
    expect(await entries('More')).toEqual([
      'Edit',
      'Move to another stage',
      'Mark as sold',
      'Undo the win',
      'Delete car',
    ])
  })

  it('has the steps with their dates, the current one, and every stage change', async () => {
    openCar(
      makeCar({
        ...repairCar,
        stage_changes: [
          { id: 1, stage: 'bidding', date: '2026-10-28' },
          { id: 2, stage: 'bought', date: '2026-11-01' },
          { id: 3, stage: 'repair', date: '2026-11-12' },
        ],
      }),
    )

    const steps = within(await screen.findByRole('list', { name: 'Stages' })).getAllByRole('listitem')
    const day = (date: string) => formatShortDate(date, today())
    const since = formatDays(daysBetween('2026-11-12', today()))
    expect(steps.map((step) => step.textContent)).toEqual([
      `Bought (done) ${day('2026-11-01')}, 11 days`,
      'Shipping Skipped',
      `Repair Since ${day('2026-11-12')}, ${since}`,
      'Listed Next',
      'Sold ',
    ])
    expect(steps[2]?.getAttribute('aria-current')).toBe('step')
    const every = screen.getByText('Every stage change (3)').parentElement
    expect([...(every?.querySelectorAll('li') ?? [])].map((change) => change.textContent)).toEqual([
      'Oct 28, 2026: Bidding',
      'Nov 1, 2026: Bought',
      'Nov 12, 2026: Repair',
    ])
  })
})

describe('the amounts of the car page', () => {
  const amounts = {
    max_bid_cents: 600000,
    purchase_price_cents: 900000,
    purchase_date: '2026-11-01',
    asking_price_cents: 1200000,
  }
  /** How often an amount is on the page. */
  const times = (text: string) => screen.queryAllByText(text, { exact: true }).length

  it('shows the max bid while bidding at the top, and not in Details', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ location: 'Lot B' })),
    })
    open('/cars/1')

    await screen.findByRole('button', { name: 'I won it' })
    expect(figures()[0]).toBe('Your max bid: $6,000.00')
    expect(region('Details').textContent).not.toContain('Max bid')
    expect(times('$6,000.00')).toBe(1)
  })

  it('shows the asking price once listed at the top, the max bid in Details', async () => {
    openCar(makeCar({ ...amounts, stage: 'listed', listed_date: '2026-11-20' }))

    await screen.findByText('Total cost so far')
    expect(figures()[1]).toBe('Asking: $12,000.00 | No offers yet')
    expect(region('Details').textContent).toContain('Max bid$6,000.00')
    expect(region('Details').textContent).not.toContain('Asking')
    expect(region('Details').textContent).not.toContain('Paid')
    expect(region('Cost so far').textContent).toContain('Purchase price$9,000.00')
    expect(times('$12,000.00')).toBe(1)
    expect(times('$6,000.00')).toBe(1)
    expect(times('$9,000.00')).toBe(1)
  })

  it('shows what a lost car went for and its max bid at the top, not in Details', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () =>
        jsonResponse(200, makeCar({ stage: 'lost', lost_sold_for_cents: 910000 })),
    })
    open('/cars/1')

    await screen.findByRole('button', { name: 'Bid on it again' })
    expect(figures()).toEqual(['It went for: $9,100.00', 'Your max bid: $6,000.00'])
    expect(screen.queryByRole('region', { name: 'Details' })).toBeNull()
  })

  it('shows both prices of a car in repair in Details, not at the top', async () => {
    openCar(makeCar({ ...amounts, stage: 'repair' }))

    await screen.findByText('Total cost so far')
    expect(figures().join()).not.toMatch(/Asking|Max bid|12,000/)
    expect(region('Details').textContent).toContain('Max bid$6,000.00')
    expect(region('Details').textContent).toContain('Asking$12,000.00')
    expect(times('$9,000.00')).toBe(1)
  })

  it('shows the sale price of a sold car at the top and in its result, the same', async () => {
    const sold = makeCar({
      ...amounts,
      stage: 'sold',
      sale_price_cents: 1150000,
      sale_date: '2026-12-01',
    })
    openCar(sold, [], makeResults({ profit_cents: 150000, return_basis_points: 1500 }))

    await within(await screen.findByRole('region', { name: 'Result' })).findByText('Sale price')
    expect(figures()[0]).toBe('Sold for: $11,500.00')
    expect(region('Result').textContent).toContain('Sale price$11,500.00')
    expect(region('Details').textContent).toContain('Max bid$6,000.00')
    expect(region('Details').textContent).toContain('Asking$12,000.00')
    expect(times('$11,500.00')).toBe(2)
    expect(times('$9,000.00')).toBe(1)
  })

  it('lists the cost groups in the API’s order, one below 0 too, then the total', async () => {
    const results = makeResults({
      total_cost_cents: 1035050,
      cost_groups: [
        { group: 'purchase', total_cents: 900000 },
        { group: 'auction_fees', total_cents: 0 },
        { group: 'shipping', total_cents: 65000 },
        { group: 'repairs', total_cents: 100000 },
        { group: 'selling', total_cents: 0 },
        { group: 'other', total_cents: -35000 },
        { group: 'loan', total_cents: 5050 },
      ],
      break_even_cents: 1035050,
      days_held: 58,
    })
    openCar(repairCar, [], results)

    const cost = await screen.findByRole('region', { name: 'Cost so far' })
    await within(cost).findByText('Total cost so far')
    expect(cost.textContent).toBe(
      'Cost so far' +
        'Purchase price$9,000.00Shipping$650.00Repairs$1,000.00Other−⁠$350.00' +
        'Loan cost$50.50Total cost so far$10,350.50' +
        'Break-even price$10,350.50Days held58 days',
    )
  })

  it.each([
    [150000, 1500, 'Profit+$1,500.00', 'Return 15%', 'profit'],
    [-50000, -500, 'Loss−⁠$500.00', 'Return −5%', 'loss'],
    [0, 0, 'Profit$0.00', 'Return 0%', 'even'],
  ])('shows a result of %i cents in words and with its sign', async (cents, percent, word, ret) => {
    const sold = makeCar({
      ...repairCar,
      stage: 'sold',
      sale_price_cents: 1000000 + cents,
      sale_date: '2026-12-01',
    })
    openCar(
      sold,
      [],
      makeResults({ profit_cents: cents, return_basis_points: percent, cash_left_cents: 400000 }),
    )

    const result = await screen.findByRole('region', { name: 'Result' })
    await within(result).findByText('Total cost')
    expect(result.querySelector('.car-result__figure')?.textContent).toBe(word)
    expect(result.querySelector('.car-result__return')?.textContent).toBe(ret)
    expect(result.textContent).toContain(
      'Purchase price$9,000.00Repairs$1,000.00Total cost$10,000.00' +
        'Days held30 daysCash left$4,000.00',
    )
    // Both are at the top.
    expect(within(result).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit sale' })).toBeDefined()
    expect(await entries('More')).toEqual(['Edit', 'Undo sale', 'Delete car'])
  })

  it('shows every fact, at the top or in Details with its label, in order', async () => {
    const car = makeCar({
      ...amounts,
      stage: 'sold',
      vin: '1FTEW1EF5GFA12345',
      mileage: 123456,
      title_type: 'rebuilt',
      color: 'Blue',
      location: 'Lot B',
      body_type: 'Sedan',
      auction_source: 'Copart',
      lot_number: '4455',
      auction_date: '2026-10-28',
      pickup_deadline: '2026-11-04',
      link: 'https://example.com/1',
      listed_date: '2026-11-20',
      listed_where: 'Facebook',
      sale_price_cents: 1150000,
      sale_date: '2026-12-01',
      buyer_name: 'Sam Rivera',
      damage_notes: 'Front bumper',
    })
    openCar(car, [], makeResults({ profit_cents: 150000, return_basis_points: 1500 }))

    const details = await screen.findByRole('region', { name: 'Details' })
    expect(details.textContent).toBe(
      'Details' +
        'LocationLot BBodySedanAuction dateOct 28, 2026Max bid$6,000.00' +
        'Pickup deadlineNov 4, 2026Linkhttps://example.com/1' +
        'Bought onNov 1, 2026Asking$12,000.00Listed onNov 20, 2026Listed atFacebook' +
        'BuyerSam RiveraDamageFront bumper',
    )
    const facts = [...document.querySelectorAll('.page-band__facts p')]
    expect(facts.map((fact) => fact.textContent)).toEqual([
      '123,456 miles · Blue · Rebuilt title',
      'VIN 1FTEW1EF5GFA12345',
      'Lot 4455 · Copart',
    ])
    expect(document.querySelector('.page-band__name')?.textContent).toContain('SoldSold Dec 1, 2026')
  })
})

describe('the loans of a car', () => {
  const attention = () => screen.queryByRole('region', { name: 'Needs attention' })

  it('shows an overdue loan right under the top, and the car’s share', async () => {
    openCar(repairCar, [makeLoan()])

    const band = await screen.findByRole('link', { name: /Overdue loan payment/ })
    expect(band.textContent).toBe('Overdue loan payment Westlake Floor Plan$865.00')
    expect(band.getAttribute('href')).toBe('/loans/5')
    const loan = region('Loan')
    expect(within(loan).getByRole('link', { name: 'Westlake Floor Plan' })).toBeDefined()
    expect(loan.textContent).toContain(
      'Payoff today$10,116.00Principal left$10,000.00Interest a day$2.00Overdue$865.00',
    )
    expect(loan.textContent).not.toContain('share')
    expect(loan.textContent).toContain(
      'These are estimates. The lender’s statement is the final word.',
    )
  })

  it('says an overdue amount is for the whole loan when the loan has more cars', async () => {
    openCar(repairCar, [sharedLoan()])

    const band = await screen.findByRole('link', { name: /Overdue loan payment/ })
    expect(band.textContent).toBe(
      'Overdue loan payment Westlake Floor Plan · on the whole loan, for 2 cars$865.00',
    )
    const loan = region('Loan')
    expect(loan.textContent).toContain('This car’s share · shared with 1 more')
    expect(loan.textContent).toContain(
      'Payoff today$5,058.00Principal left$5,000.00Interest a day$1.00',
    )
    expect(loan.textContent).toContain('Overdue on the whole loan, for 2 cars$865.00')
  })

  it('shows each of two loans, and only the overdue one needs attention', async () => {
    const credit = makeLoan({ id: 6, lender: 'Credit Union', overdue_cents: 0 })
    openCar(repairCar, [makeLoan(), credit])

    await screen.findByRole('link', { name: /Overdue loan payment/ })
    expect(within(region('Needs attention')).getAllByRole('link')).toHaveLength(1)
    const loan = region('Loan')
    expect(
      within(loan)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Westlake Floor Plan', 'Credit Union', 'Add loan'])
    expect(loan.textContent.match(/Overdue/g)).toHaveLength(1)
  })

  it('says when the car’s share is paid off', async () => {
    const loan = sharedLoan({ overdue_cents: 0 })
    const paidOff = {
      ...loan,
      shares: loan.shares.map((share) =>
        share.car.id === 1 ? { ...share, balance_cents: 0, payoff_cents: 0 } : share,
      ),
    }
    openCar(repairCar, [paidOff])

    const section = await screen.findByRole('region', { name: 'Loan' })
    await within(section).findByText('Paid off')
    expect(section.textContent).toContain('This car’s share · shared with 1 more')
    expect(section.textContent).toContain('Payoff todayPaid off')
    expect(section.textContent).not.toContain('Principal left')
    expect(attention()).toBeNull()
  })

  it('says there is no loan, and offers to add one', async () => {
    openCar()

    const section = await screen.findByRole('region', { name: 'Loan' })
    expect(await within(section).findByText('No loan on this car.')).toBeDefined()
    expect(within(section).getByRole('link', { name: 'Add loan' }).getAttribute('href')).toBe(
      '/loans/new?car=1',
    )
    expect(attention()).toBeNull()
  })

  it('waits for the overdue check before it shows anything, so nothing moves', async () => {
    const { replies } = openCar(repairCar, [makeLoan()])
    let answer: (response: Response) => void = () => undefined
    replies['GET /api/loans'] = () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      })

    await screen.findByRole('heading', { level: 1, name: '2018 Toyota Camry' })
    expect(screen.getByText('Loading…')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'List it' })).toBeNull()

    answer(jsonResponse(200, loanList(makeLoan())))
    const band = await screen.findByRole('link', { name: /Overdue loan payment/ })
    const button = screen.getByRole('button', { name: 'List it' })
    // Under the button now, so it cannot move it. The page still comes at once, not in steps.
    expect(button.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('asks for the results, the plan, the expenses, the offers, the photos and the notes at the same time as the loans', async () => {
    const { replies, fetchMock } = openCar(repairCar, [makeLoan()])
    let answer: (response: Response) => void = () => undefined
    replies['GET /api/loans'] = () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      })
    const asked = (path: string) => fetchMock.mock.calls.some(([called]) => called === path)

    await screen.findByRole('heading', { level: 1, name: '2018 Toyota Camry' })
    await waitFor(() => {
      expect(asked('/api/cars/1/results')).toBe(true)
      // The notes ask for themselves, in the render right after the page has asked.
      expect(asked('/api/cars/1/notes')).toBe(true)
    })
    expect(asked('/api/cars/1/comparison')).toBe(true)
    expect(asked('/api/cars/1/expenses')).toBe(true)
    expect(asked('/api/cars/1/offers')).toBe(true)
    expect(asked('/api/cars/1/photos')).toBe(true)
    // Nothing of them shows yet, so the main button never moves under a finger.
    expect(screen.queryByRole('button', { name: 'List it' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Expenses' })).toBeNull()
    expect(screen.getAllByText('Loading…')).toHaveLength(1)

    answer(jsonResponse(200, loanList(makeLoan())))
    expect(await screen.findByRole('button', { name: 'List it' })).toBeDefined()
    expect(await screen.findByText('Total cost so far')).toBeDefined()
  })

  it('says when the loans cannot be checked, keeps the rest working, and tries again', async () => {
    const { replies } = openCar(repairCar, [makeLoan()])
    replies['GET /api/loans'] = () => jsonResponse(500, {})

    const failed = await screen.findByText('Could not check for overdue payments')
    expect(screen.getByRole('button', { name: 'List it' })).toBeDefined()
    expect(await screen.findByText('Total cost so far')).toBeDefined()
    expect(screen.queryByText(/\$865\.00/)).toBeNull()

    replies['GET /api/loans'] = () => jsonResponse(200, loanList(makeLoan()))
    // The first Try again is the one of the check, above the Loan part's own.
    const following = failed.compareDocumentPosition(region('Loan'))
    expect(following & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(first(screen.getAllByRole('button', { name: 'Try again' })))

    expect(await screen.findByRole('link', { name: /Overdue loan payment/ })).toBeDefined()
    expect(screen.queryByText('Could not check for overdue payments')).toBeNull()
  })

  it('keeps the last band after a save until the new answer is there', async () => {
    const { replies, fetchMock } = openCar(repairCar, [makeLoan()])
    await screen.findByRole('link', { name: /Overdue loan payment/ })
    let answer: (response: Response) => void = () => undefined
    replies['GET /api/loans'] = () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      })
    replies['POST /api/cars/1/expenses'] = () => jsonResponse(201, makeExpense())
    replies['GET /api/expenses/suggestions'] = () =>
      jsonResponse(200, { vendors: [], descriptions: [] })

    fireEvent.click(await screen.findByRole('button', { name: 'Add expense' }))
    type('Amount', '45')
    type('Category', 'parts')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    // The sheet can be gone a moment before the page asks again, and only then is there an answer.
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([path]) => path === '/api/loans')).toHaveLength(2)
    })

    expect(screen.getByRole('link', { name: /Overdue loan payment/ })).toBeDefined()
    expect(screen.getByRole('button', { name: 'List it' })).toBeDefined()
    const paid = makeLoan({ overdue_cents: 0 })
    replies['GET /api/loans/5'] = () => jsonResponse(200, paid)
    answer(jsonResponse(200, loanList(paid)))
    await waitFor(() => {
      expect(attention()).toBeNull()
    })
  })
})

describe('deleting a car, and the focus', () => {
  const refusal = 'This car is in a loan with Westlake Floor Plan. Remove it from the loan first.'

  /** The car page, with the check of what goes with the car answering only when told. */
  function openDeletion(deletion: Record<string, unknown>) {
    let reply: ((response: Response) => void) | null = null
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ auction_source: 'Copart' })),
      'GET /api/cars/1/deletion': () =>
        new Promise<Response>((resolve) => {
          reply = resolve
        }),
    })
    open('/cars/1')
    return {
      fetchMock,
      answer: async (response: Response = jsonResponse(200, deletion)) => {
        await waitFor(() => {
          expect(reply).not.toBeNull()
        })
        reply?.(response)
      },
    }
  }

  /** Choose Delete car from the keyboard, and let the check answer. */
  async function press(answer: (response?: Response) => Promise<void>, response?: Response) {
    const button = await choose('More', 'Delete car')
    // "More" keeps the focus while it checks, and says it is busy.
    expect(button).toHaveProperty('disabled', false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button)
    expect(screen.getByText('Checking what goes with the car…')).toBeDefined()
    await answer(response)
    return button
  }

  const closeWith = {
    Escape: (dialog: HTMLElement) => {
      ;(dialog as HTMLDialogElement).close()
    },
    Cancel: (dialog: HTMLElement) => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    },
    // The ✕ at the top, named Close, before any Close button below it.
    '✕': (dialog: HTMLElement) => {
      fireEvent.click(first(within(dialog).getAllByRole('button', { name: 'Close' })))
    },
  }

  it.each(Object.keys(closeWith) as (keyof typeof closeWith)[])(
    'gives the focus back to More after %s in "Delete this car?"',
    async (how) => {
      const { answer } = openDeletion({ expenses: 0, stage_changes: 1, refusal: null })
      const button = await press(answer)

      const dialog = await screen.findByRole('dialog', { name: 'Delete this car?' })
      closeWith[how](dialog)
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(document.activeElement).toBe(button)
      expect(button.getAttribute('aria-disabled')).toBeNull()
    },
  )

  const refusalClose = {
    Escape: closeWith.Escape,
    Close: (dialog: HTMLElement) => {
      fireEvent.click(within(dialog).getByText('Close'))
    },
    '✕': closeWith['✕'],
  }

  it.each(Object.keys(refusalClose) as (keyof typeof refusalClose)[])(
    'gives the focus back to More after %s in "This car cannot be deleted"',
    async (how) => {
      const { answer } = openDeletion({ expenses: 0, stage_changes: 1, refusal })
      const button = await press(answer)

      const dialog = await screen.findByRole('dialog', { name: 'This car cannot be deleted' })
      refusalClose[how](dialog)
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(document.activeElement).toBe(button)
    },
  )

  it('keeps the focus on More when the check fails, and says why', async () => {
    const { answer } = openDeletion({})
    const button = await press(answer, jsonResponse(500, {}))

    await waitFor(() => {
      expect(screen.getAllByRole('status').at(-1)?.textContent).toContain(
        'Could not check what goes with the car.',
      )
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-disabled')).toBeNull()
  })

  it('sends and opens nothing more when pressed again while checking', async () => {
    const { answer, fetchMock } = openDeletion({ expenses: 0, stage_changes: 1, refusal: null })
    const button = await choose('More', 'Delete car')
    fireEvent.click(button)
    // Busy, so it does not even open.
    expect(button.getAttribute('aria-expanded')).toBe('false')
    await answer()

    expect(await screen.findByRole('dialog', { name: 'Delete this car?' })).toBeDefined()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    const checks = fetchMock.mock.calls.filter(([path]) => path === '/api/cars/1/deletion')
    expect(checks).toHaveLength(1)
  })
})

describe('turning the screen across 900px on the car page', () => {
  it('keeps an open expense sheet, what was typed in it, and the focus', async () => {
    const width = screenWidth(false)
    const { replies } = openCar()
    replies['GET /api/expenses/suggestions'] = () =>
      jsonResponse(200, { vendors: [], descriptions: [] })

    fireEvent.click(await screen.findByRole('button', { name: 'Add expense' }))
    const sheet = screen.getByRole('dialog', { name: 'Add expense' })
    type('Amount', '45')
    type('Description', 'Brake pads')
    const description = screen.getByLabelText('Description')
    description.focus()
    width.cross()

    expect(screen.getByRole('dialog', { name: 'Add expense' })).toBe(sheet)
    expect(screen.getByLabelText('Amount')).toHaveProperty('value', '45')
    expect(document.activeElement).toBe(description)
  })
})

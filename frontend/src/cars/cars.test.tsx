import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Expense, ExpenseList } from '../api/expenses.ts'
import App from '../App.tsx'
import { today } from '../format/date.ts'
import { jsonResponse, makeCar, makeResults, sentBody, stubApi } from '../testing.ts'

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
}

const brakePads: ExpenseList = {
  expenses: [makeExpense()],
  categories: [{ category: 'parts', total_cents: 4500 }],
  spent_cents: 4500,
  refunded_cents: 0,
  total_cents: 4500,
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
    expect(screen.getByRole('region', { name: 'Summary' }).textContent).toContain(
      'Went for$9,100.00',
    )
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

  it('warns what goes with a car before deleting it', async () => {
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
      'GET /api/cars/1/deletion': () => jsonResponse(200, { expenses: 2, stage_changes: 3, refusal: null }),
      'DELETE /api/cars/1': () => new Response(null, { status: 204 }),
      'GET /api/cars': () => jsonResponse(200, []),
    })
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Delete car' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete this car?',
    })
    expect(dialog.textContent).toContain('This also deletes 2 expenses and its stage history (3')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete car' }))

    expect(await screen.findByText('No cars yet')).toBeDefined()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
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

    fireEvent.click(await screen.findByRole('button', { name: 'Delete car' }))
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

    fireEvent.click(await screen.findByRole('button', { name: 'Undo the win' }))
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
    expect(screen.queryByRole('button', { name: 'Undo the win' })).toBeNull()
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

    fireEvent.click(await screen.findByRole('button', { name: 'Undo the win' }))

    expect(screen.getByRole('dialog', { name: 'Undo the win?' }).textContent).toContain(
      'This removes its purchase price of $8,500.00 and purchase date of Mar 3, 2026.',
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

    fireEvent.click(await screen.findByRole('button', { name: 'Undo the win' }))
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
    expect(screen.queryByRole('button', { name: 'Undo the win' })).toBeNull()

    cleanup()
    replies['GET /api/cars/1'] = () => jsonResponse(200, makeCar({ stage: 'lost' }))
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'Bid on it again' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Undo the win' })).toBeNull()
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

  it('records a profit, updating it as the price and fees are typed', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, listed),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': () => jsonResponse(200, noExpenses),
      // No loan on the car.
      [`GET /api/cars/1/payoffs?date=${today()}`]: () =>
        jsonResponse(200, { date: today(), payoffs: [], total_cents: 0 }),
      'POST /api/cars/1/sale': () => jsonResponse(200, sold),
    }
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    expect(within(sheet).getByText(/Leave out sales tax and tag or title money/)).toBeDefined()
    type('Sale price', '11,500')
    await waitFor(() => {
      expect(estimate(sheet)).toBe('Profit +$1,500.00, return 15%on a total cost of $10,000.00')
    })
    type('Selling fees', '300')
    expect(estimate(sheet)).toBe('Profit +$1,200.00, return 11.65%on a total cost of $10,300.00')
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
    expect(text).toContain('Total cost$10,300.00Return11.65%Days held30 days')
    expect(text).not.toContain('Shipping')
    // The profit comes first, above the list of expenses.
    const costs = screen.getByRole('region', { name: 'Costs' })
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
    expect(results().textContent).toContain('Return−5%')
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

    fireEvent.click(await screen.findByRole('button', { name: 'Undo sale' }))
    const dialog = screen.getByRole('dialog', { name: 'Undo this sale?' })
    expect(dialog.textContent).toContain('Its expenses stay, selling fees included.')
    replies['GET /api/cars/1'] = () => jsonResponse(200, listed)
    replies['GET /api/cars/1/results'] = () => jsonResponse(200, makeResults({ days_held: 58 }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo sale' }))

    expect(await screen.findByRole('heading', { name: 'Cost so far' })).toBeDefined()
    await waitFor(() => {
      expect(results().textContent).toBe(
        'Cost so farTotal cost so far$10,000.00Break-even price$10,000.00Days held58 days',
      )
    })
    expect(screen.getByRole('button', { name: 'Mark as sold' })).toBeDefined()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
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
    const replies: Record<string, () => Response> = {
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

  const costs = () => screen.getByRole('region', { name: 'Costs' })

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
    expect(screen.getByRole('status').textContent).toContain('Deleted the expense')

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

  it('are not shown for a car that was not bought', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, makeCar()),
    })
    open('/cars/1')

    expect(await screen.findByRole('button', { name: 'I won it' })).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Costs' })).toBeNull()
  })
})

describe('the cars list', () => {
  it('groups cars by stage with counts, and filters by stage', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars': () =>
        jsonResponse(200, [
          makeCar({ id: 1 }),
          makeCar({
            id: 2,
            make: 'Honda',
            model: 'Accord',
            stage: 'repair',
            purchase_price_cents: 720000,
          }),
          makeCar({
            id: 3,
            make: 'Ford',
            model: 'F-150',
            stage: 'repair',
            purchase_price_cents: 1500000,
          }),
        ]),
    })
    open('/cars')

    const repair = await screen.findByRole('region', { name: 'Repair 2' })
    expect(
      within(repair).getByRole('link', {
        name: /Honda Accord.*Paid \$7,200\.00/,
      }),
    ).toBeDefined()
    expect(screen.getByRole('region', { name: 'Bidding 1' }).textContent).toContain('Max bid')

    fireEvent.click(screen.getByRole('button', { name: 'Repair 2' }))

    expect(screen.queryByRole('region', { name: 'Bidding 1' })).toBeNull()
    expect(window.location.search).toBe('?stage=repair')
  })
})

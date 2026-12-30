import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CarDetail } from '../api/cars.ts'
import type { Expense, ExpenseList } from '../api/expenses.ts'
import App from '../App.tsx'
import { today } from '../format/date.ts'
import { jsonResponse, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const loggedIn = () => jsonResponse(200, { email: 'owner@example.com' })

function makeCar(fields: Partial<CarDetail> = {}): CarDetail {
  const car: CarDetail = {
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
    max_bid_cents: 600000,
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
    stage_changes: [{ id: 1, stage: 'bidding', date: '2026-03-02' }],
    ...fields,
  }
  return car
}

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

/** The JSON body sent with the request, such as "POST /api/cars". */
function sentBody(fetchMock: ReturnType<typeof stubApi>, request: string): unknown {
  const [method, path] = request.split(' ')
  const calls = fetchMock.mock.calls.filter(
    ([callPath, init]) => callPath === path && (init?.method ?? 'GET') === method,
  )
  const init = calls.at(-1)?.[1]
  return JSON.parse(init?.body as string)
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
      'GET /api/cars/1/deletion': () => jsonResponse(200, { expenses: 2, stage_changes: 3 }),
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
    expect(row.textContent).toContain('-$20.00')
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

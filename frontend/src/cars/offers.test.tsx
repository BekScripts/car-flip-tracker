import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarDetail } from '../api/cars.ts'
import { loadAgain } from '../api/data.ts'
import type { Offer } from '../api/offers.ts'
import App from '../App.tsx'
import { today } from '../format/date.ts'
import {
  jsonResponse,
  makeCar,
  makeResults,
  makeSaleAt,
  saleAtRequest,
  sentBody,
  stubApi,
} from '../testing.ts'
import { callLink } from './sections/phone.ts'

// All made up: no real car, lender, person or phone number.
const listedCar = makeCar({
  stage: 'listed',
  stage_date: '2026-11-20',
  purchase_price_cents: 900000,
  purchase_date: '2026-11-01',
  asking_price_cents: 1200000,
  listed_date: '2026-11-20',
})
const soldCar = makeCar({
  ...listedCar,
  stage: 'sold',
  sale_price_cents: 1150000,
  sale_date: today(),
  buyer_name: 'Sam Rivera',
})

/** As the API sends it for a car that cost $10,000.00, without a loan. */
function makeOffer(fields: Partial<Offer> = {}): Offer {
  const amount = fields.amount_cents ?? 1150000
  return {
    id: 1,
    amount_cents: amount,
    date: '2026-12-28',
    buyer_name: 'Sam Rivera',
    phone: '(305) 555-0100',
    note: null,
    profit_cents: amount - 1000000,
    return_basis_points: (amount - 1000000) / 100,
    cash_left_cents: amount,
    with_payoff: null,
    ...fields,
  }
}

const withoutFigures = {
  profit_cents: null,
  return_basis_points: null,
  cash_left_cents: null,
  with_payoff: null,
}

const listOf = (...offers: Offer[]) => ({ break_even_cents: 1000000, offers })
const soldList = (...offers: Offer[]) => ({
  break_even_cents: null,
  offers: offers.map((offer) => ({ ...offer, ...withoutFigures })),
})

type Reply = () => Response | Promise<Response>

const reply =
  (body: unknown, status = 200): Reply =>
  () =>
    jsonResponse(status, body)
const refused = (detail: unknown, status = 409) => reply({ detail }, status)

const LIST = 'GET /api/cars/1/offers'
const ADD = 'POST /api/cars/1/offers'
const saleToday = (cents: number) => `GET /api/cars/1/sale-at?price_cents=${String(cents)}`
const askingSale = makeSaleAt(1200000, [200000, 2000, 1195000])

/** A reply that waits until it is let go. */
function held(response: Reply) {
  let release: () => void = () => undefined
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    reply: async () => {
      await ready
      return response()
    },
    release: () => {
      release()
    },
  }
}

/** The page of a car with these offers. Change the replies between steps. */
function openCar(car: CarDetail = listedCar, list: unknown = listOf(), more: Record<string, Reply> = {}) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': reply({ email: 'owner@example.com' }),
    'GET /api/cars/1': reply(car),
    'GET /api/cars/1/results': reply(makeResults()),
    'GET /api/cars/1/expenses': reply({
      expenses: [],
      categories: [],
      spent_cents: 0,
      refunded_cents: 0,
      total_cents: 0,
    }),
    'GET /api/cars/1/comparison': reply({ saved_estimates: false, groups: [] }),
    'GET /api/cars/1/paperwork': reply({ items: [], missing: 0 }),
    'GET /api/loans': reply({
      loans: [],
      owed_cents: 0,
      due_this_month_cents: 0,
      interest_paid_this_year_cents: 0,
    }),
    [`GET /api/cars/1/payoffs?date=${today()}`]: reply({
      date: today(),
      payoffs: [],
      total_cents: 0,
    }),
    [LIST]: reply(list),
    [saleToday(1200000)]: reply(askingSale),
    ...more,
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  return { replies, fetchMock }
}

type FetchMock = ReturnType<typeof stubApi>

const section = () => screen.getByRole('region', { name: 'Offers' })
const findSection = () => screen.findByRole('region', { name: 'Offers' })
/** Under Asking at the top, the same is said once more. */
const findNone = async () => within(await findSection()).findByText('No offers yet')
const rows = () =>
  [...section().querySelectorAll('.offer__open')].map((row) =>
    [...row.children].map((line) => line.textContent).join(' | '),
  )
const row = (index = 0) => {
  const found = section().querySelectorAll<HTMLElement>('.offer__open')[index]
  if (!found) throw new Error(`No row ${String(index)}`)
  return found
}
const findRows = async () => {
  await findSection()
  await waitFor(() => {
    expect(rows().length).toBeGreaterThan(0)
  })
  return rows()
}
/** What a sale at the price on screen brings, with everything said under it. */
const answer = () => section().querySelector('.sale-price')?.textContent
const priceField = () => screen.getByLabelText('If it sells for')
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
const press = (name: string | RegExp, inside: HTMLElement = document.body) => {
  const button = within(inside).getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
  return button
}
const toast = () => screen.getAllByRole('status').at(-1)?.textContent
const requests = (fetchMock: FetchMock, method: string) =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') === method)
const asked = (fetchMock: FetchMock, request: string) =>
  fetchMock.mock.calls.filter(([path, init]) => `${init?.method ?? 'GET'} ${path}` === request)
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
/** Longer than the wait after typing stops. */
const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)))

let logged: unknown[][]

beforeEach(() => {
  logged = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args)
    })
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
  expect(logged).toEqual([])
})

describe('what a sale at a price would bring', () => {
  it('starts with the asking price, for a sale today without selling fees', async () => {
    const { fetchMock } = openCar()

    await findSection()
    await waitFor(() => {
      expect(answer()).toBe(
        'Profit+$2,000.00Return20%Cash left$11,950.00Break-even price$10,000.00',
      )
    })
    expect(priceField()).toHaveProperty('value', '12,000.00')
    expect(section().textContent).toContain('a sale today would bring, without selling fees')
    // The API picks today and no fees, as for the offers.
    expect(asked(fetchMock, saleToday(1200000))).toHaveLength(1)
  })

  it('says a loss with its word and sign, once typing stops', async () => {
    const { fetchMock } = openCar(listedCar, listOf(), {
      [saleToday(850000)]: reply(makeSaleAt(850000, [-150000, -1500, 845000])),
    })
    await waitFor(() => {
      expect(answer()).toContain('+$2,000.00')
    })

    type('If it sells for', '8')
    // Not the answer to the price before.
    expect(answer()).toBe('Working it out…')
    type('If it sells for', '85')
    type('If it sells for', '8,500')
    await waitFor(() => {
      expect(answer()).toBe(
        'Loss−\u2060$1,500.00Return−15%Cash left$8,450.00Break-even price$10,000.00',
      )
    })
    const prices = fetchMock.mock.calls.filter(([path]) => path.includes('sale-at'))
    expect(prices).toHaveLength(2)
  })

  it('is empty without an asking price, and asks nothing until one is typed', async () => {
    const { fetchMock } = openCar({ ...listedCar, stage: 'repair', asking_price_cents: null })

    await findSection()
    expect(priceField()).toHaveProperty('value', '')
    expect(answer()).toBe('Type a price to see the profit, the return and the cash left.')
    await pause()
    expect(fetchMock.mock.calls.some(([path]) => path.includes('sale-at'))).toBe(false)

    type('If it sells for', 'twelve')
    expect(answer()).toContain('The price cannot be read.')
    expect(within(section()).getByText('Enter an amount like 1,250.50')).toBeDefined()
    expect(priceField().getAttribute('aria-invalid')).toBe('true')

    type('If it sells for', '12,000')
    await waitFor(() => {
      expect(answer()).toContain('Profit+$2,000.00')
    })
  })

  it('leaves out the return of a car that cost nothing', async () => {
    openCar(listedCar, listOf(), {
      [saleToday(1200000)]: reply(makeSaleAt(1200000, [1200000, null, 1200000])),
    })

    await waitFor(() => {
      expect(answer()).toBe('Profit+$12,000.00Cash left$12,000.00Break-even price$0.00')
    })
  })

  const payoff = 507308
  const open = [150000, 1500, 692692] as const

  it('says that the figures are with the loans paid off, and what pays them off', async () => {
    openCar(listedCar, listOf(), {
      [saleToday(1200000)]: reply(makeSaleAt(1200000, open, { cents: payoff, figures: open })),
    })

    await waitFor(() => {
      expect(answer()).toBe(
        'Profit+$1,500.00Return15%Cash left$6,926.92Break-even price$10,500.00' +
          'These figures are with this car’s loans paid off. That takes $5,073.08 today. ' +
          'These are estimates. The lender’s statement is the final word.',
      )
    })
  })

  it('adds the API’s figures with the loans paid off when they differ by a cent', async () => {
    openCar(listedCar, listOf(), {
      [saleToday(1200000)]: reply(
        makeSaleAt(1200000, open, { cents: payoff + 1, figures: [149999, 1499, 692691] }),
      ),
    })

    await waitFor(() => {
      expect(answer()).toBe(
        'Profit+$1,500.00Return15%Cash left$6,926.92Break-even price$10,500.00' +
          'Paying off this car’s loans takes $5,073.09 today. With them paid off: ' +
          'Profit +$1,499.99, return 14.99%, cash left $6,926.91. ' +
          'These are estimates. The lender’s statement is the final word.',
      )
    })
  })

  it('says when the loans cannot be paid off today', async () => {
    openCar(listedCar, listOf(), {
      [saleToday(1200000)]: reply(makeSaleAt(1200000, open, { cents: payoff, figures: null })),
    })

    await waitFor(() => {
      expect(answer()).toContain('This car’s loans cannot be paid off today.')
    })
    expect(answer()).toContain('$5,073.08, is already off the cash left')
  })

  it('never shows a slow answer to an older price', async () => {
    const slow = held(reply(makeSaleAt(1100000, [100000, 1000, 1100000])))
    const { fetchMock } = openCar(listedCar, listOf(), {
      [saleToday(1100000)]: slow.reply,
      [saleToday(1050000)]: reply(makeSaleAt(1050000, [50000, 500, 1050000])),
    })
    await waitFor(() => {
      expect(answer()).toContain('+$2,000.00')
    })

    type('If it sells for', '11,000')
    await waitFor(() => {
      expect(asked(fetchMock, saleToday(1100000))).toHaveLength(1)
    })
    // Slow: no figures meanwhile.
    expect(answer()).toBe('Working it out…')
    type('If it sells for', '10,500')
    slow.release()
    await settle()
    expect(answer()).toBe('Working it out…')
    await waitFor(() => {
      expect(answer()).toContain('Profit+$500.00')
    })
  })

  it('uses the answer of the page only for the asking price, whatever comes last', async () => {
    const slow = held(reply(makeSaleAt(1100000, [100000, 1000, 1100000])))
    const { replies, fetchMock } = openCar(listedCar, listOf(), { [saleToday(1100000)]: slow.reply })
    await waitFor(() => {
      expect(answer()).toContain('+$2,000.00')
    })

    type('If it sells for', '11,000')
    await waitFor(() => {
      expect(asked(fetchMock, saleToday(1100000))).toHaveLength(1)
    })
    // The asking price again: its answer is there already, and the older one comes last.
    type('If it sells for', '12,000')
    expect(answer()).toContain('Profit+$2,000.00')
    slow.release()
    await settle()
    await pause()
    expect(answer()).toContain('Profit+$2,000.00')
    expect(asked(fetchMock, saleToday(1200000))).toHaveLength(1)

    // Another price stays, with its own answer, when the asking price changes on another device.
    type('If it sells for', '11,000')
    await waitFor(() => {
      expect(answer()).toContain('Profit+$1,000.00')
    })
    replies['GET /api/cars/1'] = reply({ ...listedCar, asking_price_cents: 1300000 })
    replies[saleToday(1300000)] = reply(makeSaleAt(1300000, [300000, 3000, 1300000]))
    act(() => {
      loadAgain()
    })
    await pause()
    expect(priceField()).toHaveProperty('value', '11,000')
    expect(answer()).toContain('Profit+$1,000.00')
    // Typed once more, the new asking price has the answer of the page, and the old one its own.
    type('If it sells for', '13,000')
    expect(answer()).toContain('Profit+$3,000.00')
    type('If it sells for', '12,000')
    expect(answer()).toBe('Working it out…')
    await waitFor(() => {
      expect(answer()).toContain('Profit+$2,000.00')
    })
  })

  it('shows no figures after a failed answer, and tries again', async () => {
    const { replies } = openCar(listedCar, listOf(), { [saleToday(1200000)]: reply({}, 500) })

    const failed = await screen.findByText('Could not work out a sale at this price')
    expect(answer()).not.toContain('Break-even')
    const again = held(reply(askingSale))
    replies[saleToday(1200000)] = again.reply
    const place = failed.closest<HTMLElement>('.sale-price')
    if (place === null) throw new Error('No place')
    press('Try again', place)
    await waitFor(() => {
      expect(answer()).toBe('Working it out…')
    })
    again.release()
    await waitFor(() => {
      expect(answer()).toContain('+$2,000.00')
    })
    // Try again has gone, so the focus is on the heading of the part.
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Offers' }))
    })
  })

  it('says in words that a car sold on another device has no figures', async () => {
    openCar(listedCar, listOf(), { [saleToday(1200000)]: refused('The car is already sold.') })

    await waitFor(() => {
      expect(answer()).toBe('The car is already sold.')
    })
    expect(within(section()).queryByRole('alert')).toBeNull()
  })
})

describe('the offers of a car', () => {
  it('are asked with the other parts, under the main button, which does not move', async () => {
    const loans = held(
      reply({ loans: [], owed_cents: 0, due_this_month_cents: 0, interest_paid_this_year_cents: 0 }),
    )
    const slow = held(reply(listOf(makeOffer())))
    const { fetchMock } = openCar(listedCar, listOf(), {
      'GET /api/loans': loans.reply,
      [LIST]: slow.reply,
    })
    await waitFor(() => {
      expect(asked(fetchMock, LIST)).toHaveLength(1)
    })
    expect(asked(fetchMock, saleToday(1200000))).toHaveLength(1)
    expect(asked(fetchMock, 'GET /api/cars/1/results')).toHaveLength(1)

    loans.release()
    const main = await screen.findByRole('button', { name: 'Mark as sold' })
    const before = main.compareDocumentPosition(section())
    expect(before & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Everything above the main button is there already, and stays the same.
    const top = () => document.querySelector('.page-band__who')?.textContent
    const above = top()
    slow.release()
    await findRows()
    expect(screen.getByRole('button', { name: 'Mark as sold' })).toBe(main)
    expect(top()).toBe(above)
  })

  it('come in the order of the API, each with its figures, two of the same amount too', async () => {
    openCar(
      listedCar,
      listOf(
        makeOffer({ id: 4, amount_cents: 1160000, note: 'Cash, this week' }),
        makeOffer({ id: 9, date: '2026-12-27', buyer_name: 'Alex Kim', phone: null }),
        makeOffer({ id: 2, date: '2026-12-26', buyer_name: null, phone: null }),
        makeOffer({ id: 7, amount_cents: 950000 }),
      ),
    )

    expect(await findRows()).toEqual([
      '$11,600.00 Profit +$1,600.00 | Dec 28, 2026 · Sam Rivera | Cash, this week',
      '$11,500.00 Profit +$1,500.00 | Dec 27, 2026 · Alex Kim',
      '$11,500.00 Profit +$1,500.00 | Dec 26, 2026',
      '$9,500.00 Loss −\u2060$500.00 | Dec 28, 2026 · Sam Rivera',
    ])
    expect(
      within(section())
        .getAllByRole('button', { name: /^Accept/ })
        .map((button) => button.textContent),
    ).toEqual([
      'Accept the offer of $11,600.00 from Sam Rivera',
      'Accept the offer of $11,500.00 from Alex Kim',
      'Accept the offer of $11,500.00',
      'Accept the offer of $9,500.00 from Sam Rivera',
    ])
  })

  it('add the profit with the loans paid off only where the API’s differs', async () => {
    const paidOff = (profit: number) => ({
      profit_cents: profit,
      return_basis_points: 1500,
      cash_left_cents: 1,
    })
    openCar(
      listedCar,
      listOf(
        makeOffer({ id: 1, with_payoff: paidOff(149999) }),
        makeOffer({ id: 2, with_payoff: paidOff(150000) }),
      ),
    )

    expect(await findRows()).toEqual([
      '$11,500.00 Profit +$1,500.00 | With this car’s loans paid off: Profit +$1,499.99 | ' +
        'Dec 28, 2026 · Sam Rivera',
      '$11,500.00 Profit +$1,500.00 | Dec 28, 2026 · Sam Rivera',
    ])
  })

  it('have a link that calls, or only the text when there is no whole number', async () => {
    openCar(
      listedCar,
      listOf(makeOffer({ id: 1 }), makeOffer({ id: 2, phone: 'ask at the front desk' })),
    )

    await findRows()
    const call = within(section()).getByRole('link', { name: 'Call (305) 555-0100' })
    expect(call.getAttribute('href')).toBe('tel:3055550100')
    expect(within(section()).getAllByRole('link')).toHaveLength(1)
    expect(within(section()).getByText('ask at the front desk')).toBeDefined()
  })

  it('say when there are none yet', async () => {
    openCar()

    expect(await findNone()).toBeDefined()
    expect(within(section()).getByRole('button', { name: 'Add offer' })).toBeDefined()
  })

  it('show no list after a failed load, and try again', async () => {
    const { replies } = openCar(listedCar, listOf(), { [LIST]: reply({}, 500) })

    const failed = await within(await findSection()).findByText('Could not load the offers')
    expect(rows()).toEqual([])
    expect(screen.queryByText('No offers yet')).toBeNull()
    replies[LIST] = reply(listOf(makeOffer()))
    press('Try again', failed.closest('section') ?? undefined)
    expect(await findRows()).toHaveLength(1)
  })

  it.each(['bidding', 'lost'] as const)('are not there and not asked in %s', async (stage) => {
    const { fetchMock } = openCar(makeCar({ stage }))

    expect(await screen.findByRole('button', { name: 'More' })).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Offers' })).toBeNull()
    expect(fetchMock.mock.calls.some(([path]) => /offers|sale-at/.test(path))).toBe(false)
  })
})

describe('adding, changing and deleting an offer', () => {
  it('adds one, today unless another date is picked', async () => {
    const { replies, fetchMock } = openCar()
    await findNone()

    press('Add offer')
    const sheet = screen.getByRole('dialog', { name: 'Add offer' })
    expect(document.activeElement).toBe(within(sheet).getByLabelText('Offer'))
    expect(within(sheet).getByLabelText('Date')).toHaveProperty('value', today())
    expect(within(sheet).getByLabelText('Phone').getAttribute('inputmode')).toBe('tel')
    type('Offer', '11,500')
    type('Buyer', ' Sam Rivera ')
    type('Phone', '(305) 555-0100')
    type('Note', 'Cash')
    const added = makeOffer({ date: today(), note: 'Cash' })
    replies[ADD] = reply(added, 201)
    replies[LIST] = reply(listOf(added))
    press('Save', sheet)

    expect(await findRows()).toHaveLength(1)
    expect(sentBody(fetchMock, ADD)).toEqual({
      amount_cents: 1150000,
      date: today(),
      buyer_name: ' Sam Rivera ',
      phone: '(305) 555-0100',
      note: 'Cash',
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toast()).toBe('Added the offer of $11,500.00')
  })

  it('needs only the amount', async () => {
    const { replies, fetchMock } = openCar()
    await findNone()
    press('Add offer')
    const sheet = screen.getByRole('dialog', { name: 'Add offer' })
    press('Save', sheet)
    expect(requests(fetchMock, 'POST')).toHaveLength(0)
    expect(document.activeElement).toBe(within(sheet).getByLabelText('Offer'))

    type('Offer', '9000')
    replies[ADD] = reply(makeOffer({ amount_cents: 900000, buyer_name: null, phone: null }), 201)
    press('Save', sheet)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, ADD)).toEqual({
      amount_cents: 900000,
      date: today(),
      buyer_name: '',
      phone: '',
      note: '',
    })
  })

  it('changes one, starting from everything it has', async () => {
    const offer = makeOffer({ note: 'Cash' })
    const { replies, fetchMock } = openCar(listedCar, listOf(offer))
    await findRows()

    row().focus()
    fireEvent.click(row())
    const sheet = screen.getByRole('dialog', { name: 'Edit offer' })
    expect(within(sheet).getByLabelText('Offer')).toHaveProperty('value', '11,500.00')
    expect(within(sheet).getByLabelText('Phone')).toHaveProperty('value', '(305) 555-0100')
    type('Offer', '11,600')
    type('Phone', '')
    const changed = makeOffer({ amount_cents: 1160000, phone: null, note: 'Cash' })
    replies['PUT /api/offers/1'] = reply(changed)
    const list = held(reply(listOf(changed)))
    replies[LIST] = list.reply
    press('Save', sheet)

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/offers/1')).toEqual({
      amount_cents: 1160000,
      date: '2026-12-28',
      buyer_name: 'Sam Rivera',
      phone: '',
      note: 'Cash',
    })
    // The row still has the old amount, so it opens nothing and cannot be accepted yet.
    expect(rows()[0]).toContain('$11,500.00')
    fireEvent.click(row())
    press(/^Accept/, section())
    expect(screen.queryByRole('dialog')).toBeNull()

    list.release()
    await waitFor(() => {
      expect(rows()[0]).toContain('$11,600.00 Profit +$1,600.00')
    })
    press(/^Accept/, section())
    expect(screen.getByLabelText('Sale price')).toHaveProperty('value', '11,600.00')
  })

  it('deletes one, and Undo adds it back as the API deleted it', async () => {
    const offer = makeOffer({ note: 'Cash' })
    const { replies, fetchMock } = openCar(listedCar, listOf(offer))
    await findRows()

    fireEvent.click(row())
    replies['DELETE /api/offers/1'] = reply(offer)
    replies[LIST] = reply(listOf())
    press('Delete offer', screen.getByRole('dialog', { name: 'Edit offer' }))
    expect(await findNone()).toBeDefined()
    expect(toast()).toBe('Deleted the offer of $11,500.00Undo')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add offer' }))

    replies[ADD] = reply(makeOffer({ id: 2, note: 'Cash' }), 201)
    replies[LIST] = reply(listOf(makeOffer({ id: 2, note: 'Cash' })))
    press('Undo')
    expect(await findRows()).toEqual([
      '$11,500.00 Profit +$1,500.00 | Dec 28, 2026 · Sam Rivera | Cash',
    ])
    expect(sentBody(fetchMock, ADD)).toEqual({
      amount_cents: 1150000,
      date: '2026-12-28',
      buyer_name: 'Sam Rivera',
      phone: '(305) 555-0100',
      note: 'Cash',
    })
  })

  it('says why an offer cannot be added once the car was sold elsewhere, and keeps it', async () => {
    const { fetchMock } = openCar(listedCar, listOf(), {
      [ADD]: refused('The car is already sold.'),
    })
    await findNone()
    press('Add offer')
    const sheet = screen.getByRole('dialog', { name: 'Add offer' })
    type('Offer', '11,500')
    type('Buyer', 'Sam Rivera')
    const button = press('Save', sheet)

    const error = await within(sheet).findByRole('alert')
    expect(error.textContent).toBe('Not savedThe car is already sold.')
    expect(within(sheet).getByLabelText('Offer')).toHaveProperty('value', '11,500.00')
    expect(within(sheet).getByLabelText('Buyer')).toHaveProperty('value', 'Sam Rivera')
    expect(document.activeElement).toBe(button)
    expect(requests(fetchMock, 'POST')).toHaveLength(1)
  })

  it('says when Undo fails because the car was sold elsewhere, without the buyer', async () => {
    const { replies } = openCar(listedCar, listOf(makeOffer()), {
      'DELETE /api/offers/1': reply(makeOffer()),
      [ADD]: refused('The car is already sold.'),
    })
    await findRows()
    fireEvent.click(row())
    replies[LIST] = reply(listOf())
    press('Delete offer', screen.getByRole('dialog', { name: 'Edit offer' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))

    await waitFor(() => {
      expect(toast()).toBe('Could not undo. The car is already sold.')
    })
  })

  it('puts the API’s errors at their fields', async () => {
    openCar(listedCar, listOf(), {
      [ADD]: refused(
        [
          { loc: ['body', 'date'], msg: 'Value error, Must not be after today' },
          { loc: ['body', 'phone'], msg: 'Value error, At most 40 characters' },
        ],
        422,
      ),
    })
    await findNone()
    press('Add offer')
    const sheet = screen.getByRole('dialog', { name: 'Add offer' })
    type('Offer', '11,500')
    press('Save', sheet)

    expect(await within(sheet).findByText('Must not be after today')).toBeDefined()
    expect(within(sheet).getByText('At most 40 characters')).toBeDefined()
    expect(document.activeElement).toBe(within(sheet).getByLabelText('Phone'))
  })

  it('sends once when Save is pressed again while it saves', async () => {
    const slow = held(reply(makeOffer(), 201))
    const { fetchMock } = openCar(listedCar, listOf(), { [ADD]: slow.reply })
    await findNone()
    press('Add offer')
    const sheet = screen.getByRole('dialog', { name: 'Add offer' })
    type('Offer', '11,500')
    const button = press('Save', sheet)
    fireEvent.click(button)
    await waitFor(() => {
      expect(button.textContent).toBe('Saving…')
    })
    fireEvent.click(button)
    expect(button).toHaveProperty('disabled', false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    slow.release()
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(requests(fetchMock, 'POST')).toHaveLength(1)
  })

  it('sends once when Delete is pressed again, and keeps the focus when it fails', async () => {
    const slow = held(reply({}, 500))
    const { fetchMock } = openCar(listedCar, listOf(makeOffer()), {
      'DELETE /api/offers/1': slow.reply,
    })
    await findRows()
    fireEvent.click(row())
    const sheet = screen.getByRole('dialog', { name: 'Edit offer' })
    const button = press('Delete offer', sheet)
    fireEvent.click(button)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    slow.release()

    expect((await within(sheet).findByRole('alert')).textContent).toContain('Not deleted')
    expect(document.activeElement).toBe(button)
    expect(requests(fetchMock, 'DELETE')).toHaveLength(1)
    expect(rows()).toHaveLength(1)
  })
})

describe('accepting an offer', () => {
  const offer = makeOffer()
  const accept = () => {
    press(/^Accept/, section())
    return screen.getByRole('dialog', { name: 'Mark as sold' })
  }
  const outcome = (sheet: HTMLElement) => sheet.querySelector('.sale-outcome')?.textContent
  const saleReply = {
    [saleAtRequest(1150000, today())]: reply(makeSaleAt(1150000, [150000, 1500, 1145000])),
  }

  it('opens the sale form with its amount and buyer, and today', async () => {
    openCar(listedCar, listOf(makeOffer({ id: 5, amount_cents: 1160000 }), offer), saleReply)
    await findRows()

    press('Accept the offer of $11,500.00 from Sam Rivera')
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    expect(within(sheet).getByLabelText('Sale price')).toHaveProperty('value', '11,500.00')
    expect(within(sheet).getByLabelText('Buyer')).toHaveProperty('value', 'Sam Rivera')
    expect(within(sheet).getByLabelText('Sale date')).toHaveProperty('value', today())
    await waitFor(() => {
      expect(outcome(sheet)).toBe('Profit +$1,500.00Return 15%Cash left $11,450.00')
    })
  })

  it('leaves the buyer empty when the offer has none', async () => {
    openCar(listedCar, listOf(makeOffer({ buyer_name: null })), saleReply)
    await findRows()

    expect(within(accept()).getByLabelText('Buyer')).toHaveProperty('value', '')
  })

  it('changes nothing when it is closed, and starts from the offer again', async () => {
    const { fetchMock } = openCar(listedCar, listOf(offer), saleReply)
    await findRows()
    const sheet = accept()
    type('Sale price', '9,000')
    press('Close', sheet)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    expect(fetchMock.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true)
    expect(rows()).toHaveLength(1)
    expect(within(accept()).getByLabelText('Sale price')).toHaveProperty('value', '11,500.00')
  })

  it('saves only the sale, once, and the result says what the form said', async () => {
    const slow = held(reply(soldCar))
    const { replies, fetchMock } = openCar(listedCar, listOf(offer), {
      ...saleReply,
      'POST /api/cars/1/sale': slow.reply,
    })
    await findRows()
    const sheet = accept()
    await waitFor(() => {
      expect(outcome(sheet)).toContain('Profit +$1,500.00')
    })
    const button = within(sheet).getByRole('button', { name: 'Mark as sold' })
    await waitFor(() => {
      expect(button).toHaveProperty('disabled', false)
    })
    button.focus()
    fireEvent.click(button)
    fireEvent.click(button)

    replies['GET /api/cars/1'] = reply(soldCar)
    replies[LIST] = reply(soldList(offer))
    replies[saleToday(1200000)] = refused('The car is already sold.')
    replies['GET /api/cars/1/results'] = reply(
      makeResults({ profit_cents: 150000, return_basis_points: 1500, cash_left_cents: 1145000 }),
    )
    slow.release()

    const result = await screen.findByRole('region', { name: 'Result' })
    await waitFor(() => {
      expect(result.textContent).toContain('Profit+$1,500.00Return 15%')
    })
    expect(result.textContent).toContain('Cash left$11,450.00')
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toEqual({
      sale_price_cents: 1150000,
      sale_date: today(),
      buyer_name: 'Sam Rivera',
      selling_fees_cents: null,
      pay_off_loans: false,
    })
    // The offer itself is neither changed nor deleted.
    const changes = fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET')
    expect(changes.map(([path]) => path)).toEqual(['/api/cars/1/sale'])
    expect(await findRows()).toEqual(['$11,500.00  | Dec 28, 2026 · Sam Rivera'])
    // Accept has gone, so the focus goes to the title, as for any sale.
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
    })
  })

  it('keeps what was typed when the car was sold elsewhere', async () => {
    openCar(listedCar, listOf(offer), {
      ...saleReply,
      'POST /api/cars/1/sale': refused('The car is already sold.'),
    })
    await findRows()
    const sheet = accept()
    const button = within(sheet).getByRole('button', { name: 'Mark as sold' })
    await waitFor(() => {
      expect(button).toHaveProperty('disabled', false)
    })
    fireEvent.click(button)

    expect((await within(sheet).findByRole('alert')).textContent).toContain(
      'The car is already sold.',
    )
    expect(within(sheet).getByLabelText('Buyer')).toHaveProperty('value', 'Sam Rivera')
  })
})

describe('the offers of a sold car', () => {
  it('stand under the result without figures, and none can be added or accepted', async () => {
    const { fetchMock } = openCar(soldCar, soldList(makeOffer(), makeOffer({ id: 2, phone: null })))

    expect(await findRows()).toEqual([
      '$11,500.00  | Dec 28, 2026 · Sam Rivera',
      '$11,500.00  | Dec 28, 2026 · Sam Rivera',
    ])
    const left = [...document.querySelectorAll('.car__column:first-child > section h2')]
    expect(left.map((title) => title.textContent)).toEqual(['Result', 'Notes', 'Expenses', 'Offers'])
    expect(section().textContent).not.toMatch(/Profit|Loss|Break-even|sale today/)
    expect(within(section()).queryByRole('button', { name: /Add|Accept/ })).toBeNull()
    expect(within(section()).queryByRole('textbox')).toBeNull()
    expect(within(section()).getByRole('link').getAttribute('href')).toBe('tel:3055550100')
    expect(fetchMock.mock.calls.some(([path]) => path.includes('sale-at'))).toBe(false)
  })

  it('are left out when it had none', async () => {
    const { fetchMock } = openCar(soldCar, soldList())

    await screen.findByRole('region', { name: 'Result' })
    await waitFor(() => {
      expect(asked(fetchMock, LIST)).toHaveLength(1)
    })
    await settle()
    expect(screen.queryByRole('region', { name: 'Offers' })).toBeNull()
  })

  it('can be corrected, such as to remove a phone number', async () => {
    const { replies, fetchMock } = openCar(soldCar, soldList(makeOffer()))
    await findRows()
    fireEvent.click(row())
    const sheet = screen.getByRole('dialog', { name: 'Edit offer' })
    type('Phone', '')
    replies['PUT /api/offers/1'] = reply(makeOffer({ phone: null, ...withoutFigures }))
    replies[LIST] = reply(soldList(makeOffer({ phone: null })))
    press('Save', sheet)

    await waitFor(() => {
      expect(within(section()).queryByRole('link')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/offers/1')).toMatchObject({
      phone: '',
      buyer_name: 'Sam Rivera',
    })
  })

  it('are deleted after a question, because Undo could not add one back', async () => {
    const { replies, fetchMock } = openCar(soldCar, soldList(makeOffer()), {
      'DELETE /api/offers/1': reply(makeOffer(withoutFigures)),
    })
    await findRows()
    fireEvent.click(row())
    press('Delete offer', screen.getByRole('dialog', { name: 'Edit offer' }))
    const question = screen.getByRole('dialog', { name: 'Delete this offer?' })
    expect(question.textContent).toContain('this cannot be undone')
    expect(requests(fetchMock, 'DELETE')).toHaveLength(0)
    replies[LIST] = reply(soldList())
    const button = press('Delete offer', question)
    fireEvent.click(button)

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Offers' })).toBeNull()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(requests(fetchMock, 'DELETE')).toHaveLength(1)
    expect(toast()).toBe('Deleted the offer of $11,500.00')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })

  it('say so when they cannot be loaded', async () => {
    const { replies } = openCar(soldCar, soldList(), { [LIST]: reply({}, 500) })

    const failed = await within(await findSection()).findByText('Could not load the offers')
    replies[LIST] = reply(soldList(makeOffer()))
    press('Try again', failed.closest('section') ?? undefined)
    expect(await findRows()).toHaveLength(1)
  })
})

describe('a buyer’s name and phone number', () => {
  it('are never in an address, an error or a message', async () => {
    const { fetchMock } = openCar(listedCar, listOf(makeOffer()), {
      'PUT /api/offers/1': reply({ detail: 'Sam Rivera (305) 555-0100' }, 500),
      'DELETE /api/offers/1': reply({ detail: 'Sam Rivera (305) 555-0100' }, 500),
    })
    await findRows()
    fireEvent.click(row())
    const sheet = screen.getByRole('dialog', { name: 'Edit offer' })
    press('Save', sheet)
    await within(sheet).findByText('Not saved')
    press('Delete offer', sheet)
    await within(sheet).findByText('Not deleted')

    const said = screen.getAllByRole('alert').map((alert) => alert.textContent)
    const paths = fetchMock.mock.calls.map(([path]) => path)
    for (const text of [...said, ...paths, window.location.href, document.title, toast()]) {
      expect(text).not.toMatch(/Sam|Rivera|555/)
    }
    // And nothing was written to the console, as after every test here.
    expect(logged).toEqual([])
  })
})

describe('the link that calls', () => {
  it.each([
    ['(305) 555-0100', 'tel:3055550100'],
    ['+1 305.555.0100', 'tel:+13055550100'],
    ['305-555-0100 ext. 4', 'tel:3055550100'],
    ['Mobile 305 555 0100', 'tel:3055550100'],
    ['3055550100', 'tel:3055550100'],
    ['ask at the desk', null],
    ['room 12, after 5', null],
  ])('for %s is %s', (phone, link) => {
    expect(callLink(phone)).toBe(link)
  })
})


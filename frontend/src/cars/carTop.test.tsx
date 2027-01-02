import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SavedEstimates } from '../api/bids.ts'
import type { CarDetail } from '../api/cars.ts'
import type { Comparison } from '../api/comparison.ts'
import { loadAgain } from '../api/data.ts'
import type { Offer } from '../api/offers.ts'
import App from '../App.tsx'
import type { Stage } from '../domain/stages.ts'
import { today } from '../format/date.ts'
import {
  jsonResponse,
  makeCar,
  makeResults,
  makeSaleAt,
  stubApi,
} from '../testing.ts'
import { choose, findMenu } from '../testing-server.ts'
import carTopCss from './CarTop.css?raw'
import photosCss from './photos.css?raw'

// All made up: no real car, person, lender or amount.

// A browser gives the focus back to what had it before the dialog. testing-setup.ts does not.
beforeEach(() => {
  const openers = new WeakMap<HTMLDialogElement, Element | null>()
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (
    this: HTMLDialogElement,
  ) {
    openers.set(this, document.activeElement)
    this.open = true
  })
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (
    this: HTMLDialogElement,
  ) {
    if (!this.open) return
    this.open = false
    setTimeout(() => this.dispatchEvent(new Event('close')))
    const opener = openers.get(this)
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

type Reply = () => Response | Promise<Response>
const reply =
  (body: unknown, status = 200): Reply =>
  () =>
    jsonResponse(status, body)
const down = reply({}, 500)

/** A reply that waits until it is let go. */
function held(then: Reply) {
  let release: () => void = () => undefined
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return { reply: () => ready.then(then), release: () => { release() } }
}

const purchase = { purchase_price_cents: 900000, purchase_date: '2026-11-01' }
const sale = { sale_price_cents: 1150000, sale_date: '2026-12-10' }
/** A car in this stage, with what the database makes sure it has then. */
const carIn = (stage: Stage, fields: Partial<CarDetail> = {}) =>
  makeCar({
    stage,
    stage_date: '2026-12-02',
    stage_changes: [{ id: 1, stage, date: '2026-12-02' }],
    ...(stage === 'bidding' || stage === 'lost' ? {} : purchase),
    ...(stage === 'sold' ? sale : {}),
    ...fields,
  })

const makeEstimates = (fields: Partial<SavedEstimates> = {}): SavedEstimates => ({
  auction_fee_basis_points: 1000,
  auction_fee_fixed_cents: 10000,
  target_profit_cents: 150000,
  target_profit_basis_points: null,
  expected_sale_price_cents: 1099001,
  repairs_cents: 80000,
  shipping_cents: 0,
  selling_costs_cents: 0,
  other_costs_cents: 0,
  saved: true,
  max_bid: null,
  ...fields,
})

const makeComparison = (fields: Partial<Comparison> = {}): Comparison => ({
  saved_estimates: true,
  groups: [],
  purchase_price_cents: 900000,
  loan_cost_cents: 0,
  expected_sale_price_cents: 1399003,
  sale_price_cents: null,
  sale_price_difference_cents: null,
  planned_profit_cents: 294507,
  profit_cents: null,
  profit_difference_cents: null,
  expected_profit_cents: 277067,
  ...fields,
})
const noPlan = makeComparison({
  saved_estimates: false,
  expected_sale_price_cents: null,
  planned_profit_cents: null,
  expected_profit_cents: null,
})

const makeOffer = (id: number, cents: number): Offer => ({
  id,
  amount_cents: cents,
  date: '2026-12-28',
  buyer_name: null,
  phone: null,
  note: null,
  profit_cents: null,
  return_basis_points: null,
  cash_left_cents: null,
  with_payoff: null,
})

const CAR = 'GET /api/cars/1'
const RESULTS = 'GET /api/cars/1/results'
const PLAN = 'GET /api/cars/1/comparison'
const OFFERS = 'GET /api/cars/1/offers'
const PHOTOS = 'GET /api/cars/1/photos'
const ESTIMATES = 'GET /api/cars/1/bid-estimates'
const atBid = (cents: number) => `GET /api/cars/1/bid-estimates/at?bid_cents=${String(cents)}`
const saleToday = (cents: number) => `GET /api/cars/1/sale-at?price_cents=${String(cents)}`

/** The page of a car. Change the replies between steps. */
function openCar(car: CarDetail, more: Record<string, Reply> = {}) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': reply({ email: 'owner@example.com' }),
    [CAR]: reply(car),
    [RESULTS]: reply(makeResults()),
    [PLAN]: reply(noPlan),
    [OFFERS]: reply({ break_even_cents: null, offers: [] }),
    [PHOTOS]: reply({ photos: [], can_add: false }),
    [ESTIMATES]: reply(makeEstimates({ saved: false, expected_sale_price_cents: null })),
    'GET /api/cars/1/expenses': reply({
      expenses: [],
      categories: [],
      spent_cents: 0,
      refunded_cents: 0,
      total_cents: 0,
      can_add_files: false,
    }),
    'GET /api/expenses/suggestions': reply({ vendors: [], descriptions: [] }),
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
    ...more,
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  const asked = (request: string) =>
    fetchMock.mock.calls.filter(([path, init]) => `${init?.method ?? 'GET'} ${path}` === request)
      .length
  return { replies, fetchMock, asked }
}

const top = () => {
  const band = document.querySelector<HTMLElement>('header.page-band')
  if (band === null) throw new Error('No top')
  return band
}
const region = (name: string) => screen.getByRole('region', { name })
const title = () => screen.getByRole('heading', { level: 1 })
/** Each figure as "label: value | the line under it". */
const figures = () =>
  [...top().querySelectorAll('.figure-strip__figure')].map((figure) => {
    const [label, ...lines] = [...figure.children].map((line) => line.textContent.trim())
    return `${label ?? ''}: ${lines.filter((line) => line !== '').join(' | ')}`
  })
/** The figures once nothing of them is on its way. */
async function findFigures() {
  await waitFor(() => {
    expect(top().querySelector('.figure-strip')).not.toBeNull()
    expect(top().querySelector('[data-loading]')).toBeNull()
    expect(top().querySelector('.figure-strip')?.textContent).not.toContain('Loading…')
  })
  return figures()
}
const ready = () => findMenu('More')
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
/** As after a change on another device, once this one loads everything again. */
async function change(replies: Record<string, Reply>, car: CarDetail) {
  replies[CAR] = reply(car)
  act(() => {
    loadAgain()
  })
  await settle()
  await settle()
}
const press = (name: string, inside: HTMLElement = document.body) => {
  const button = within(inside).getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
  return button
}
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
const dialogGone = () =>
  waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })

describe('the figures at the top of a car', () => {
  it('in bidding are the max bid, and what the saved estimates lead to at it', async () => {
    openCar(carIn('bidding', { max_bid_cents: 640000 }), {
      [ESTIMATES]: reply(makeEstimates()),
      [atBid(640000)]: reply({ total_cost_cents: 843507, profit_cents: 255494 }),
    })
    expect(await findFigures()).toEqual([
      'Your max bid: $6,400.00',
      'All in at that bid: $8,435.07',
      'Expected sale: $10,990.01',
      'Profit at that bid: +$2,554.94',
    ])
    expect(screen.getByLabelText('Expected sale price')).toHaveProperty('value', '10,990.01')
  })

  it('say a loss at that bid, and take a bid of zero for an amount', async () => {
    openCar(carIn('bidding', { max_bid_cents: 0 }), {
      [ESTIMATES]: reply(makeEstimates()),
      [atBid(0)]: reply({ total_cost_cents: 1100000, profit_cents: -999 }),
    })
    const shown = await findFigures()
    expect(shown[0]).toBe('Your max bid: $0.00')
    expect(shown[3]).toBe('Loss at that bid: −\u2060$9.99')
  })

  it.each([
    ['estimates that are not saved', { saved: false }, 640000, 'No plan yet', 'No plan yet'],
    ['no sale price', { expected_sale_price_cents: null }, 640000, 'No sale price yet', 'No sale price yet'],
    ['no max bid', {}, null, 'No max bid yet', '$10,990.01'],
  ] as const)('in bidding ask nothing at the bid with %s, and say so', async (_, plan, bid, at, expected) => {
    const { fetchMock } = openCar(carIn('bidding', { max_bid_cents: bid }), {
      [ESTIMATES]: reply(makeEstimates(plan)),
    })
    const shown = await findFigures()
    await settle()
    expect(shown).toEqual([
      `Your max bid: ${bid === null ? 'Not set' : '$6,400.00'}`,
      `All in at that bid: ${at}`,
      `Expected sale: ${expected}`,
      `Profit at that bid: ${at}`,
    ])
    expect(shown.join()).not.toContain('$0.00')
    expect(fetchMock.mock.calls.some(([path]) => path.includes('bid-estimates/at'))).toBe(false)
  })

  it.each(['bought', 'shipping', 'repair'] as const)(
    'in %s are those of Cost so far and Plan vs. actual, to the cent',
    async (stage) => {
      openCar(carIn(stage), {
        [RESULTS]: reply(
          makeResults({
            total_cost_cents: 1090708,
            break_even_cents: 1090708,
            money_tied_up_cents: 483275,
            days_held: 38,
          }),
        ),
        [PLAN]: reply(makeComparison()),
      })
      expect(await findFigures()).toEqual([
        'Cost so far: $10,907.08 | Also the break-even',
        'Expected sale: $13,990.03',
        'Expected profit: +$2,770.67 | Planned +$2,945.07',
        'Your cash in it: $4,832.75',
        'Held: 38 days',
      ])
      expect(region('Cost so far').textContent).toContain('Total cost so far$10,907.08')
      expect(region('Cost so far').textContent).toContain('Break-even price$10,907.08')
      expect(region('Cost so far').textContent).toContain('Days held38 days')
      expect(region('Plan vs. actual').textContent).toContain(
        'Expected profit+$2,770.67Planned profit+$2,945.07',
      )
    },
  )

  it('say an expected loss, and zero as an amount', async () => {
    openCar(carIn('repair'), {
      [RESULTS]: reply(makeResults({ money_tied_up_cents: 0, days_held: 0 })),
      [PLAN]: reply(makeComparison({ expected_profit_cents: -1, planned_profit_cents: 0 })),
    })
    const shown = await findFigures()
    expect(shown[2]).toBe('Expected loss: −\u2060$0.01 | Planned $0.00')
    expect(shown[3]).toBe('Your cash in it: $0.00')
    expect(shown[4]).toBe('Held: less than a day')
  })

  it.each([
    ['No plan yet', noPlan],
    [
      'No sale price yet',
      makeComparison({
        expected_sale_price_cents: null,
        planned_profit_cents: null,
        expected_profit_cents: null,
      }),
    ],
  ])('say "%s" in place of an expected sale and profit', async (words, comparison) => {
    openCar(carIn('repair'), { [PLAN]: reply(comparison) })
    const shown = await findFigures()
    expect(shown.slice(1, 3)).toEqual([`Expected sale: ${words}`, `Expected profit: ${words}`])
  })

  it('once listed are the asking price with the best offer, and a sale at it', async () => {
    const { asked } = openCar(carIn('listed', { asking_price_cents: 1249500 }), {
      [saleToday(1249500)]: reply(makeSaleAt(1249500, [249123, 2490, 1249500])),
      [OFFERS]: reply({
        break_even_cents: 1000377,
        offers: [makeOffer(2, 1160000), makeOffer(1, 1100000)],
      }),
    })
    await findFigures()
    // The offers are only a line under Asking, so the figures do not wait for them.
    await waitFor(() => {
      expect(figures()).toEqual([
        'Cost so far: $10,000.00 | Also the break-even',
        'Asking: $12,495.00 | Best offer $11,600.00',
        'Profit at asking: +$2,491.23 | Without selling fees',
        'Your cash in it: $10,000.00',
        'Held: 30 days',
      ])
    })
    expect(region('Offers').querySelector('.sale-price')?.textContent).toContain('Profit+$2,491.23')
    // One answer for both places.
    expect(asked(saleToday(1249500))).toBe(1)
  })

  it('once listed say what is missing, or a loss', async () => {
    const { fetchMock } = openCar(carIn('listed'))
    await findFigures()
    await waitFor(() => {
      expect(figures().slice(1, 3)).toEqual([
        'Asking: No price yet | No offers yet',
        'Profit at asking: No price yet',
      ])
    })
    expect(fetchMock.mock.calls.some(([path]) => path.includes('sale-at'))).toBe(false)
    cleanup()
    openCar(carIn('listed', { asking_price_cents: 800000 }), {
      [saleToday(800000)]: reply(makeSaleAt(800000, [-200000, -2000, 800000])),
    })
    expect((await findFigures())[2]).toBe('Loss at asking: −\u2060$2,000.00 | Without selling fees')
  })

  it.each([
    [150001, 1305, 'Profit: +$1,500.01', 'Return: 13.05%', 'Profit+$1,500.01'],
    [-50000, -417, 'Loss: −\u2060$500.00', 'Return: −4.17%', 'Loss−\u2060$500.00'],
    [0, 0, 'Profit: $0.00', 'Return: 0%', 'Profit$0.00'],
    // Nothing was paid, so there is no return to work out.
    [1150000, null, 'Profit: +$11,500.00', 'Return: No cost', 'Profit+$11,500.00'],
  ])('once sold are those of the result, for %i cents', async (cents, percent, profit, ret, word) => {
    openCar(carIn('sold'), {
      [RESULTS]: reply(
        makeResults({
          profit_cents: cents,
          return_basis_points: percent,
          money_tied_up_cents: null,
          days_held: 39,
        }),
      ),
    })
    expect(await findFigures()).toEqual([
      'Sold for: $11,500.00',
      'Total cost: $10,000.00',
      profit,
      ret,
      'Held: 39 days',
    ])
    const result = region('Result')
    expect(result.querySelector('.car-result__figure')?.textContent).toBe(word)
    expect(result.textContent).toContain('Sale price$11,500.00')
    expect(result.textContent).toContain('Total cost$10,000.00Days held39 days')
  })

  it('of a lost car are what it went for and the max bid, known or not', async () => {
    openCar(carIn('lost', { lost_sold_for_cents: 990000, max_bid_cents: 870000 }))
    expect(await findFigures()).toEqual(['It went for: $9,900.00', 'Your max bid: $8,700.00'])
    cleanup()
    openCar(carIn('lost', { max_bid_cents: null }))
    expect(await findFigures()).toEqual(['It went for: Not known', 'Your max bid: Not set'])
  })

  it('are asked for once, together with the parts under them', async () => {
    const { asked } = openCar(carIn('listed', { asking_price_cents: 1200000 }), {
      [saleToday(1200000)]: reply(makeSaleAt(1200000, [200000, 2000, 1200000])),
    })
    await findFigures()
    await settle()
    for (const request of [CAR, RESULTS, PLAN, OFFERS, PHOTOS, 'GET /api/cars/1/expenses', 'GET /api/loans']) {
      expect([request, asked(request)]).toEqual([request, 1])
    }
  })
})

describe('figures that load or fail', () => {
  it('come together the first time, in the room of their labels', async () => {
    const slow = held(reply(makeComparison()))
    openCar(carIn('repair'), { [PLAN]: slow.reply })
    await ready()
    await screen.findByText('Total cost so far')
    expect(top().querySelector('.figure-strip--waiting')).not.toBeNull()
    expect(top().querySelectorAll('dt')).toHaveLength(5)
    slow.release()
    expect((await findFigures())[1]).toBe('Expected sale: $13,990.03')
    expect(top().querySelector('.figure-strip--waiting')).toBeNull()
  })

  it('stay beside one that failed, and Try again asks only for that one', async () => {
    const { replies, asked } = openCar(carIn('repair'), { [PLAN]: down })
    expect(await findFigures()).toEqual([
      'Cost so far: $10,000.00 | Also the break-even',
      'Expected sale: Could not load',
      'Expected profit: Could not load',
      'Your cash in it: $10,000.00',
      'Held: 30 days',
    ])
    expect(within(top()).getByRole('alert').textContent).toBe(
      'Could not load all figures. The server had a problem (HTTP 500).',
    )

    const slow = held(reply(makeComparison()))
    replies[PLAN] = slow.reply
    press('Try again', top())
    await settle()
    expect(within(top()).getByRole('status').textContent).toBe('Loading…')
    expect(figures()[0]).toBe('Cost so far: $10,000.00 | Also the break-even')
    slow.release()
    await waitFor(() => {
      expect(figures()[2]).toBe('Expected profit: +$2,770.67 | Planned +$2,945.07')
    })
    expect([asked(PLAN), asked(RESULTS), asked(OFFERS)]).toEqual([2, 1, 1])
    // It loaded for the part below as well.
    expect(region('Plan vs. actual').textContent).toContain('+$2,770.67')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await waitFor(() => {
      expect(document.activeElement).toBe(title())
    })
  })

  const shared = [
    ['Cost so far', 'repair', RESULTS, makeResults()],
    ['Result', 'sold', RESULTS, makeResults({ profit_cents: 150000 })],
    ['Plan vs. actual', 'repair', PLAN, makeComparison()],
    ['Offers', 'listed', saleToday(1200000), makeSaleAt(1200000, [200000, 2000, 1200000])],
    ['Bid', 'bidding', ESTIMATES, makeEstimates()],
  ] as const
  it.each(shared.flatMap((each) => [['the part', ...each] as const, ['the top', ...each] as const]))(
    'keep the focus in %s when Try again was pressed there, shared with %s',
    async (where, name, stage, request, body) => {
      const { replies } = openCar(carIn(stage, { asking_price_cents: 1200000 }), {
        [request]: down,
        [atBid(600000)]: reply({ total_cost_cents: 800000, profit_cents: 299001 }),
      })
      await findFigures()
      await settle()
      const place = where === 'the top' ? top : () => region(name)
      press('Try again', place())
      await settle()
      await waitFor(() => {
        expect(document.activeElement).toBe(within(place()).getByRole('button', { name: 'Try again' }))
      })
      // Once loaded: from the section to its heading, and from the top to the title of the car.
      replies[request] = reply(body)
      press('Try again', place())
      await settle()
      await waitFor(() => {
        expect(document.activeElement).toBe(
          where === 'the top' ? title() : screen.getByRole('heading', { level: 2, name }),
        )
      })
    },
  )

  it('say it once, in their own room, when all of them failed', async () => {
    const { asked } = openCar(carIn('repair'), { [PLAN]: down, [RESULTS]: down })
    const alert = await within(await waitFor(top)).findByRole('alert')
    expect(alert.textContent).toContain('Could not load the figures.')
    expect(within(top()).getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
    press('Try again', top())
    await settle()
    expect([asked(PLAN), asked(RESULTS)]).toEqual([2, 2])
  })

  it('keep the last cost when it cannot be loaded again, as the part below does', async () => {
    const { replies } = openCar(carIn('repair'))
    await findFigures()
    replies[RESULTS] = down
    await change(replies, carIn('repair'))
    const alert = await within(top()).findByRole('alert')
    expect(figures()[0]).toBe('Cost so far: $10,000.00 | Also the break-even')
    expect(region('Cost so far').textContent).toContain('$10,000.00')
    expect(alert.textContent).toContain('Could not load the latest figures.')
  })

  it('never keep the expected sale and profit beside the error when the plan cannot be loaded again', async () => {
    const { replies } = openCar(carIn('repair'), { [PLAN]: reply(makeComparison()) })
    expect((await findFigures()).slice(1, 3)).toEqual([
      'Expected sale: $13,990.03',
      'Expected profit: +$2,770.67 | Planned +$2,945.07',
    ])
    replies[PLAN] = down
    await change(replies, carIn('repair'))
    const alert = await within(top()).findByRole('alert')
    expect(figures()).toEqual([
      'Cost so far: $10,000.00 | Also the break-even',
      'Expected sale: Could not load',
      'Expected profit: Could not load',
      'Your cash in it: $10,000.00',
      'Held: 30 days',
    ])
    expect(alert.textContent).toContain('Could not load all figures.')
  })

  it('only say under Asking that the offers failed', async () => {
    openCar(carIn('listed', { asking_price_cents: 1200000 }), {
      [OFFERS]: down,
      [saleToday(1200000)]: reply(makeSaleAt(1200000, [200000, 2000, 1200000])),
    })
    await findFigures()
    await waitFor(() => {
      expect(figures()[1]).toBe('Asking: $12,000.00 | Could not load the offers')
    })
    expect(within(top()).queryByRole('alert')).toBeNull()
    expect(within(region('Offers')).getByRole('button', { name: 'Try again' })).toBeDefined()
  })

  it('take a refusal for an answer, not for an error', async () => {
    const reason = 'The car is already sold.'
    openCar(carIn('listed', { asking_price_cents: 1200000 }), {
      [saleToday(1200000)]: reply({ detail: reason }, 409),
    })
    expect((await findFigures())[2]).toBe('Profit at asking: Not possible today')
    expect(top().textContent).not.toContain(reason)
    expect(region('Offers').textContent).toContain(reason)
    cleanup()
    // The sale price was taken out on another device between the two answers.
    openCar(carIn('bidding'), {
      [ESTIMATES]: reply(makeEstimates()),
      [atBid(600000)]: reply({ detail: 'Add the expected sale price first.' }, 409),
    })
    expect((await findFigures())[1]).toBe('All in at that bid: No sale price yet')
    expect(within(top()).queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('never show what the old max bid led to beside a new one', async () => {
    const { replies } = openCar(carIn('bidding'), {
      [ESTIMATES]: reply(makeEstimates()),
      [atBid(600000)]: reply({ total_cost_cents: 800000, profit_cents: 299001 }),
    })
    await findFigures()
    const slow = held(reply({ total_cost_cents: 910000, profit_cents: 189001 }))
    replies[atBid(700000)] = slow.reply
    await change(replies, carIn('bidding', { max_bid_cents: 700000 }))
    await waitFor(() => {
      expect(figures()[0]).toBe('Your max bid: $7,000.00')
    })
    expect(figures()).toEqual([
      'Your max bid: $7,000.00',
      'All in at that bid: Loading…',
      'Expected sale: $10,990.01',
      'Profit at that bid: Loading…',
    ])
    slow.release()
    expect((await findFigures())[1]).toBe('All in at that bid: $9,100.00')
  })
})

describe('which car it is', () => {
  const photo = {
    id: 9,
    media_type: 'image/jpeg',
    size_bytes: 1,
    width: 4,
    height: 3,
    original_name: 'a.jpg',
    created_at: '2026-12-30T15:00:00Z',
  }

  it('shows its first photo and only what is filled in', async () => {
    openCar(carIn('repair', { vin: '4T1B11HK5JU000017', lot_number: 'B-204' }), {
      [PHOTOS]: reply({ photos: [photo, { ...photo, id: 10 }], can_add: true }),
    })
    await ready()
    // Its room is there with the buttons. The photo comes a moment later: nothing waits for it.
    expect(top().querySelector('.page-band__picture')).not.toBeNull()
    await waitFor(() => {
      const picture = top().querySelector('.page-band__picture img')
      expect(picture?.getAttribute('src')).toBe('/api/files/9/small')
    })
    expect([...top().querySelectorAll('.page-band__facts p')].map((line) => line.textContent)).toEqual([
      'VIN 4T1B11HK5JU000017',
      'Lot B-204',
    ])
  })

  it('keeps the photo in its own room, as it is taken out of the layout', () => {
    // jsdom does not lay out the page. Without the second rule the photo covers the whole page.
    expect(photosCss).toMatch(/\.photo-tile__picture \{\s*position: absolute;\s*inset: 0;/)
    expect(carTopCss).toMatch(/\.page-band__picture \{\s*position: relative;/)
  })

  it('leaves no place for a picture or facts there are none of', async () => {
    openCar(carIn('repair'))
    await ready()
    expect(top().querySelector('.page-band__picture, .page-band__facts')).toBeNull()
  })

  it('waits the first time for the photos, but not for a failed answer or the next ones', async () => {
    const slow = held(down)
    const { replies } = openCar(carIn('repair'), { [PHOTOS]: slow.reply })
    await screen.findByRole('heading', { level: 1, name: '2018 Toyota Camry' })
    await settle()
    const name = title()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getAllByText('Loading…')).toHaveLength(1)
    slow.release()
    const main = await screen.findByRole('button', { name: 'List it' })
    expect(top().querySelector('.page-band__picture')).toBeNull()

    replies[PHOTOS] = () => new Promise<Response>(() => undefined)
    await change(replies, carIn('repair'))
    expect(screen.getByRole('button', { name: 'List it' })).toBe(main)
    expect(title()).toBe(name)
  })

  it.each([
    ['bidding', /^Bidding\d+ days in this stage, since Dec 2, 2026$/],
    ['repair', /^Repair\d+ days in this stage$/],
    ['sold', /^SoldSold Dec 10, 2026$/],
    ['lost', /^LostLost Dec 2, 2026$/],
  ] as const)('says how long it is in %s, or since when', async (stage, words) => {
    openCar(carIn(stage))
    await ready()
    const name = title().textContent
    expect(top().querySelector('.page-band__name')?.textContent.slice(name.length)).toMatch(words)
  })

  it.each([
    ['repair', 1, true, true],
    ['sold', 1, true, true],
    ['bidding', 1, false, false],
    ['lost', 1, false, false],
    ['bidding', 2, false, true],
    ['lost', 2, false, true],
  ] as const)('in %s with %i changes has the stages: %s, every change: %s', async (stage, count, strip, every) => {
    const changes = [
      { id: 1, stage: 'bidding' as const, date: '2026-11-20' },
      { id: 2, stage, date: '2026-12-02' },
    ]
    openCar(carIn(stage, { stage_changes: changes.slice(-count) }))
    await ready()
    expect(screen.queryByRole('list', { name: 'Stages' }) !== null).toBe(strip)
    const list = screen.queryByText(`Every stage change (${String(count)})`)
    expect(list !== null).toBe(every)
    if (every) expect(top().querySelector('.history')?.textContent).toContain('Dec 2, 2026')
  })
})

describe('what can be done', () => {
  const entries = async (menu: string) => {
    const button = await findMenu(menu)
    fireEvent.click(button)
    const list = [...(button.nextElementSibling?.children ?? [])].map((entry) => entry.textContent)
    fireEvent.click(button)
    return list
  }
  const MOVE = 'Move to another stage'
  const bought = ['Expense', 'Note', 'Offer', 'Loan', 'Photo']
  const unsold = ['Edit', MOVE, 'Mark as sold', 'Undo the win', 'Delete car']

  it.each([
    ['bidding', ['I won it', 'Didn’t get it'], ['Note', 'Photo'], ['Edit', MOVE, 'Delete car']],
    ['bought', ['It’s on its way'], bought, unsold],
    ['shipping', ['It arrived'], bought, unsold],
    ['repair', ['List it'], bought, unsold],
    ['listed', ['Mark as sold'], bought, ['Edit', MOVE, 'Undo the win', 'Delete car']],
    ['sold', ['Edit sale'], ['Expense', 'Note', 'Loan', 'Photo'], ['Edit', 'Undo sale', 'Delete car']],
    ['lost', ['Bid on it again'], ['Note', 'Photo'], ['Edit', 'Delete car']],
  ] as const)('in %s is only what that stage allows', async (stage, buttons, add, more) => {
    openCar(carIn(stage), { [PHOTOS]: reply({ photos: [], can_add: true }) })
    await ready()
    const shown = [...top().querySelectorAll('.page-band__actions .button')]
    expect(shown.map((button) => button.textContent)).toEqual([...buttons, 'Add', 'More'])
    expect(top().querySelectorAll('.button--primary')).toHaveLength(stage === 'sold' ? 0 : 1)
    expect(await entries('Add')).toEqual(add)
    expect(await entries('More')).toEqual(more)
  })

  it.each([
    ['off', reply({ photos: [], can_add: false })],
    ['not known', down],
  ])('has no Photo while adding is %s', async (_, photos) => {
    openCar(carIn('repair'), { [PHOTOS]: photos })
    expect(await entries('Add')).toEqual(['Expense', 'Note', 'Offer', 'Loan'])
    expect(top().querySelector('input[type=file]')).toBeNull()
  })

  it('opens the forms of today, and closing one gives the focus back', async () => {
    openCar(carIn('repair'))
    for (const [menu, entry, name] of [
      ['Add', 'Expense', 'Add expense'],
      ['Add', 'Offer', 'Add offer'],
      ['More', MOVE, MOVE],
      ['More', 'Mark as sold', 'Mark as sold'],
      ['More', 'Undo the win', 'Undo the win?'],
    ] as const) {
      const button = await choose(menu, entry)
      const sheet = screen.getByRole('dialog', { name })
      fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
      await dialogGone()
      expect([entry, document.activeElement]).toEqual([entry, button])
    }
  })

  it('goes to the field for a new note, which is the one of the notes', async () => {
    openCar(carIn('repair'))
    await choose('Add', 'Note')
    expect(document.activeElement).toBe(within(region('Notes')).getByLabelText('New note'))
  })

  it('has Edit and Loan as links to their pages', async () => {
    openCar(carIn('repair'))
    fireEvent.click(await findMenu('Add'))
    expect(within(top()).getByRole('link', { name: 'Loan' }).getAttribute('href')).toBe(
      '/loans/new?car=1',
    )
    fireEvent.click(await findMenu('More'))
    expect(within(top()).getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/cars/1/edit')
  })
})

describe('the focus, once the stage is another one', () => {
  const save = async (sheet: HTMLElement, name: string) => {
    await waitFor(() => {
      expect(within(sheet).getByRole('button', { name })).toHaveProperty('disabled', false)
    })
    press(name, sheet)
    await dialogGone()
    await settle()
  }

  it('goes to the main button after Undo the win, whose entry is gone', async () => {
    const { replies } = openCar(carIn('repair'), {
      'DELETE /api/cars/1/purchase': reply(carIn('bidding')),
    })
    await choose('More', 'Undo the win')
    replies[CAR] = reply(carIn('bidding'))
    await save(screen.getByRole('dialog'), 'Undo the win')
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'I won it' }))
    })
  })

  it('goes to the title after Mark as sold from More, as there is no next step', async () => {
    const { replies } = openCar(carIn('repair'), { 'POST /api/cars/1/sale': reply(carIn('sold')) })
    await choose('More', 'Mark as sold')
    type('Sale price', '11,500')
    replies[CAR] = reply(carIn('sold'))
    replies[RESULTS] = reply(makeResults({ profit_cents: 150000 }))
    await save(screen.getByRole('dialog'), 'Mark as sold')
    await waitFor(() => {
      expect(document.activeElement).toBe(title())
    })
  })

  it('stays on More after Move to another stage, which is still in it', async () => {
    const { replies } = openCar(carIn('repair'), { 'POST /api/cars/1/stage': reply(carIn('shipping')) })
    const more = await choose('More', 'Move to another stage')
    type('Move to', 'shipping')
    replies[CAR] = reply(carIn('shipping'))
    await save(screen.getByRole('dialog'), 'Save')
    await screen.findByRole('button', { name: 'It arrived' })
    expect(document.activeElement).toBe(more)
  })

  it('goes to Add when Photo goes while it has the focus', async () => {
    const { replies } = openCar(carIn('repair'), { [PHOTOS]: reply({ photos: [], can_add: true }) })
    const add = await findMenu('Add')
    fireEvent.click(add)
    within(top()).getByRole('button', { name: 'Photo' }).focus()
    replies[PHOTOS] = reply({ photos: [], can_add: false })
    await change(replies, carIn('repair'))
    await waitFor(() => {
      expect(within(top()).queryByRole('button', { name: 'Photo' })).toBeNull()
    })
    expect(document.activeElement).toBe(add)
  })
})

describe('a car that is changed on another device', () => {
  it('keeps an open form and what is typed, also when its stage has no such entry', async () => {
    const { replies } = openCar(carIn('listed', { asking_price_cents: null }))
    await choose('Add', 'Offer')
    type('Offer', '11,500')
    type('Buyer', 'Sam Rivera')
    replies[RESULTS] = reply(makeResults({ profit_cents: 150000 }))
    replies['POST /api/cars/1/offers'] = reply({ detail: 'The car is already sold.' }, 409)
    await change(replies, carIn('sold'))

    const sheet = screen.getByRole('dialog', { name: 'Add offer' })
    expect(within(sheet).getByLabelText('Offer')).toHaveProperty('value', '11,500')
    expect(within(sheet).getByLabelText('Buyer')).toHaveProperty('value', 'Sam Rivera')
    press('Save', sheet)
    expect((await within(sheet).findByRole('alert')).textContent).toContain('The car is already sold.')
  })

  it('keeps a sale that is being typed when the car is sold there', async () => {
    const { replies } = openCar(carIn('repair'))
    await choose('More', 'Mark as sold')
    type('Sale price', '11,500')
    replies[RESULTS] = reply(makeResults({ profit_cents: 150000 }))
    await change(replies, carIn('sold'))
    expect(screen.getByRole('dialog', { name: 'Mark as sold' })).toBeDefined()
    expect(screen.getByLabelText('Sale price')).toHaveProperty('value', '11,500')
  })

  it('keeps the question about a win that is undone there, and says why it cannot be now', async () => {
    const reason = 'This car is not won.'
    const { replies } = openCar(carIn('bought'), {
      'DELETE /api/cars/1/purchase': reply({ detail: reason }, 409),
    })
    await choose('More', 'Undo the win')
    await change(replies, carIn('bidding'))
    const question = screen.getByRole('dialog', { name: 'Undo the win?' })
    expect(question.textContent).toContain('$9,000.00')
    press('Undo the win', question)
    expect(await within(question).findByText(reason)).toBeDefined()
  })

  it('moves nothing from a stage it is not in any more', async () => {
    const { replies, fetchMock } = openCar(carIn('repair'))
    await ready()
    replies[CAR] = reply(carIn('listed'))
    act(() => {
      loadAgain()
    })
    // Pressed before the new answer is there.
    press('List it')
    await waitFor(() => {
      expect(screen.getByRole('dialog').textContent).toContain('This car is in another stage now.')
    })
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })
})

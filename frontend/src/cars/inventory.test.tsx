import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InventoryAlert, InventoryCar } from '../api/inventory.ts'
import App from '../App.tsx'
import { formatDate, today } from '../format/date.ts'
import { jsonResponse, makeInventoryCar, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

/** A window of this many pixels, at the normal text size. */
function windowOf(pixels: number) {
  let width = pixels
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      const from = /^\(min-width: ([\d.]+)rem\)$/.exec(query)?.[1]
      return from !== undefined && width >= Number(from) * 16
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
  return {
    becomes(next: number) {
      width = next
      act(() => {
        for (const listener of listeners) listener()
      })
    },
  }
}

const PHONE = 390
const LAPTOP = 1024
const DESK = 1280

/** "2026-12-29" for -1, and a day after today for 1. */
function daysFromToday(days: number) {
  return new Date(Date.parse(`${today()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

type Replies = Parameters<typeof stubApi>[0]

function openCars(cars: InventoryCar[], width: number, path = '/cars') {
  const size = windowOf(width)
  const replies: Replies = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/inventory': () => jsonResponse(200, cars),
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', path)
  render(<App />)
  const asked = () => fetchMock.mock.calls.map(([address]) => address)
  return { replies, asked, size }
}

const text = (element: Element | null | undefined) =>
  (element?.textContent ?? '').replaceAll('\u2060', '').replace(/\s+/g, ' ').trim()

const loaded = () => screen.findAllByRole('region', { name: /^(In progress|Sold and lost) \d/ })

/** The cells of each row, each with its note after a slash. */
const cellsOf = (table: HTMLElement) =>
  [...table.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => {
      const note = cell.querySelector('.table__note, .car-next__note')
      const all = text(cell)
      if (!note) return all
      return `${all.slice(0, all.length - text(note).length).trim()} / ${text(note)}`
    }),
  )

const headsOf = (table: HTMLElement) =>
  within(table)
    .getAllByRole('columnheader')
    .map((head) => head.textContent)

const phoneRow = (name: RegExp) => text(screen.getByRole('link', { name }))
const rowOf = (name: string | RegExp) => {
  const row = screen.getByRole('link', { name }).closest('tr')
  if (!row) throw new Error('No row')
  return row
}

/** One car in each stage with the figures the API gives it, in an order the API could give. */
const everyStage = (): InventoryCar[] => [
  makeInventoryCar({
    id: 7,
    make: 'Kia',
    model: 'Forte',
    stage: 'lost',
    stage_date: '2026-12-12',
    lost_sold_for_cents: 845000,
  }),
  makeInventoryCar({
    id: 6,
    make: 'Chevrolet',
    model: 'Malibu',
    stage: 'sold',
    stage_date: '2026-11-20',
    sale_date: '2026-11-18',
    sale_price_cents: 760000,
    total_cost_cents: 843722,
    days_held: 53,
    profit_cents: -83722,
    profit_kind: 'realized',
  }),
  makeInventoryCar({
    id: 4,
    make: 'Ford',
    model: 'F-150',
    mileage: 96240,
    stage: 'repair',
    stage_date: daysFromToday(-30),
    total_cost_cents: 1090708,
    days_held: 1038,
    profit_cents: 277067,
    profit_kind: 'expected',
  }),
  makeInventoryCar({
    id: 1,
    make: 'Honda',
    model: 'Civic',
    auction_date: '2027-06-06',
    max_bid_cents: 640000,
    profit_cents: 255500,
    profit_kind: 'at_max_bid',
  }),
  makeInventoryCar({
    id: 5,
    make: 'Nissan',
    model: 'Altima',
    mileage: 1,
    stage: 'listed',
    stage_date: daysFromToday(-61),
    asking_price_cents: 849500,
    total_cost_cents: 709500,
    days_held: 96,
    profit_cents: 140000,
    profit_kind: 'at_asking',
  }),
  makeInventoryCar({
    id: 2,
    make: 'Toyota',
    model: 'RAV4',
    stage: 'bought',
    stage_date: daysFromToday(-2),
    total_cost_cents: 532000,
    days_held: 1,
  }),
  makeInventoryCar({
    id: 3,
    make: 'Subaru',
    model: 'Outback',
    stage: 'shipping',
    stage_date: today(),
    asking_price_cents: 900000,
    total_cost_cents: 614000,
    days_held: 0,
    profit_cents: -50000,
    profit_kind: 'expected',
  }),
]

describe('the table of cars', () => {
  it('has the exact figures of the API for every stage, in seven columns from 1,280px', async () => {
    openCars(everyStage(), DESK)

    await loaded()
    const [progress, done] = screen.getAllByRole('table')
    if (!progress || !done) throw new Error('No tables')
    expect(headsOf(progress)).toEqual([
      'Car',
      'Stage',
      'Days held',
      'Cost so far',
      'Asking',
      'Profit',
      'Next',
    ])
    expect(cellsOf(progress)).toEqual([
      [
        '2018 Honda Civic',
        'Bidding / Auction Jun 6, 2027',
        '',
        '',
        '$6,400.00 / max bid',
        '+$2,555.00 / at max bid',
        'I won it',
      ],
      ['2018 Toyota RAV4', 'Bought / 2 days', '1', '$5,320.00', '', 'Not known yet', 'It’s on its way'],
      [
        '2018 Subaru Outback',
        'Shipping / less than a day',
        '0',
        '$6,140.00',
        '$9,000.00',
        '−$500.00 / expected',
        'It arrived',
      ],
      [
        '2018 Ford F-150 / 96,240 miles',
        'Repair / 30 days',
        '1,038',
        '$10,907.08',
        '',
        '+$2,770.67 / expected',
        'List it',
      ],
      [
        '2018 Nissan Altima / 1 mile',
        'Listed / 61 days',
        '96',
        '$7,095.00',
        '$8,495.00',
        '+$1,400.00 / at asking',
        'Mark as sold',
      ],
    ])
    expect(headsOf(done)).toEqual([
      'Car',
      'Ended',
      'Days held',
      'Total cost',
      'Sold for',
      'Profit',
      'Next',
    ])
    expect(cellsOf(done)).toEqual([
      ['2018 Chevrolet Malibu', 'Sold / Nov 18, 2026', '53', '$8,437.22', '$7,600.00', '−$837.22', ''],
      ['2018 Kia Forte', 'Lost / Dec 12, 2026', '', '', '$8,450.00 / went for', '', ''],
    ])
    expect(screen.getByRole('region', { name: 'In progress 5' }).contains(progress)).toBe(true)
    expect(screen.getByRole('region', { name: 'Sold and lost 2' }).contains(done)).toBe(true)
  })

  it('has the days held under the cost below 1,280px, and keeps the focus when that changes', async () => {
    const { size } = openCars(everyStage(), 1279)

    await loaded()
    const [progress] = screen.getAllByRole('table')
    if (!progress) throw new Error('No table')
    expect(headsOf(progress)).toEqual(['Car', 'Stage', 'Cost so far', 'Asking', 'Profit', 'Next'])
    expect(cellsOf(progress).map((cells) => cells[2])).toEqual([
      '',
      '$5,320.00 / 1 day held',
      '$6,140.00 / 0 days held',
      '$10,907.08 / 1,038 days held',
      '$7,095.00 / 96 days held',
    ])

    const link = screen.getByRole('link', { name: '2018 Ford F-150' })
    link.focus()
    size.becomes(DESK)
    expect(headsOf(progress)).toContain('Days held')
    expect(document.activeElement).toBe(link)
    size.becomes(LAPTOP)
    expect(headsOf(progress)).not.toContain('Days held')
    expect(document.activeElement).toBe(link)
  })

  it('has one link in each row, for the name, and nothing else to reach or to announce', async () => {
    openCars(everyStage(), DESK)

    await loaded()
    for (const row of document.querySelectorAll('tbody tr')) {
      const links = row.querySelectorAll('a, button, [tabindex], [role]')
      expect(links).toHaveLength(1)
      expect(row.querySelector('th')?.contains(links[0] ?? null)).toBe(true)
      expect(row.hasAttribute('tabindex')).toBe(false)
      expect(row.hasAttribute('role')).toBe(false)
    }
    expect(screen.getByRole('link', { name: '2018 Ford F-150' }).getAttribute('href')).toBe('/cars/4')
  })
})

describe('a click on a row of the table', () => {
  /** In the last cell, away from the link. */
  const cell = (name: string) => {
    const last = rowOf(name).lastElementChild
    if (!last) throw new Error('No cell')
    return last
  }
  const back = async () => {
    await act(async () => {
      const arrived = new Promise((resolve) => {
        window.addEventListener('popstate', resolve, { once: true })
      })
      window.history.back()
      await arrived
    })
    await loaded()
  }

  it('opens its own car, each of them', async () => {
    openCars(everyStage(), DESK)

    await loaded()
    for (const { id, make, model } of everyStage()) {
      fireEvent.click(cell(`2018 ${make} ${model}`))
      expect(window.location.pathname).toBe(`/cars/${String(id)}`)
      await back()
    }
  })

  it('opens its own car after another order, a filter and a search', async () => {
    const two = [
      makeInventoryCar({ id: 21, model: 'Corolla', stage: 'repair' }),
      makeInventoryCar({ id: 22, model: 'Prius', stage: 'repair' }),
    ]
    const { replies } = openCars(two, DESK)
    replies['GET /api/inventory?q=toyota'] = () => jsonResponse(200, [...two].reverse())

    await loaded()
    fireEvent.click(screen.getByRole('button', { name: 'Repair 2' }))
    fireEvent.change(screen.getByLabelText('Search cars'), { target: { value: 'toyota' } })
    await waitFor(() => {
      expect(screen.getAllByRole('rowheader').map(text)).toEqual(['2018 Toyota Prius', '2018 Toyota Corolla'])
    })
    fireEvent.click(cell('2018 Toyota Prius'))
    expect(window.location.pathname).toBe('/cars/22')

    await back()
    expect(window.location.search).toBe('?stage=repair&q=toyota')
    fireEvent.click(cell('2018 Toyota Corolla'))
    expect(window.location.pathname).toBe('/cars/21')
  })

  it.each([
    ['with Ctrl', { ctrlKey: true }],
    ['with Cmd', { metaKey: true }],
    ['with Shift', { shiftKey: true }],
    ['with Alt', { altKey: true }],
    ['of another button', { button: 1 }],
  ])('%s opens nothing here', async (_, how) => {
    openCars(everyStage(), DESK)

    await loaded()
    fireEvent.click(cell('2018 Ford F-150'), how)
    expect(window.location.pathname).toBe('/cars')
  })

  it('at the end of selecting an amount opens nothing', async () => {
    openCars(everyStage(), DESK)

    await loaded()
    const amount = screen.getByText('$10,907.08')
    window.getSelection()?.selectAllChildren(amount)
    fireEvent.click(amount)
    expect(window.location.pathname).toBe('/cars')

    window.getSelection()?.removeAllRanges()
    fireEvent.click(amount)
    expect(window.location.pathname).toBe('/cars/4')
  })
})

describe('the rows of cars on a phone', () => {
  it('have the exact figures of the API for every stage, and what the profit is', async () => {
    openCars(everyStage(), PHONE)

    await loaded()
    expect(screen.queryByRole('table')).toBeNull()
    expect(
      screen
        .getAllByRole('link', { name: /^2018/ })
        .map((link) => text(link)),
    ).toEqual([
      '2018 Honda Civic Bidding Auction Jun 6, 2027 Max bid $6,400.00 I won it +$2,555.00 profit at max bid',
      '2018 Toyota RAV4 Bought 2 days Cost $5,320.00 It’s on its way Profit not known yet',
      '2018 Subaru Outback Shipping less than a day Cost $6,140.00 Asking $9,000.00 It arrived −$500.00 loss expected',
      '2018 Ford F-150 Repair 30 days Cost $10,907.08 List it +$2,770.67 profit expected',
      '2018 Nissan Altima Listed 61 days Cost $7,095.00 Asking $8,495.00 Mark as sold +$1,400.00 profit at asking',
      '2018 Chevrolet Malibu Sold Nov 18, 2026 Cost $8,437.22 Sold for $7,600.00 −$837.22 loss',
      '2018 Kia Forte Lost Dec 12, 2026 Went for $8,450.00',
    ])
    expect(screen.getByRole('link', { name: /F-150/ }).getAttribute('href')).toBe('/cars/4')
  })

  it('hold the longest name and amounts without leaving any out', async () => {
    openCars(
      [
        makeInventoryCar({
          make: 'Mercedes-Benz',
          model: 'Sprinter 3500',
          trim: 'High Roof Extended Cargo',
          stage: 'listed',
          stage_date: today(),
          asking_price_cents: 2147483647,
          total_cost_cents: 2147483647,
          profit_cents: -2147483647,
          profit_kind: 'at_asking',
        }),
      ],
      PHONE,
    )

    await loaded()
    expect(phoneRow(/Mercedes/)).toBe(
      '2018 Mercedes-Benz Sprinter 3500 High Roof Extended Cargo Listed less than a day ' +
        'Cost $21,474,836.47 Asking $21,474,836.47 Mark as sold −$21,474,836.47 loss at asking',
    )
  })
})

describe('an amount that is 0, and one that is missing', () => {
  const zero = { max_bid_cents: 0, asking_price_cents: 0, total_cost_cents: 0, profit_cents: 0 }

  it.each([
    [PHONE, 'Cost $0.00 Asking $0.00 Mark as sold $0.00 profit at asking'],
    [DESK, '0 $0.00 $0.00 $0.00 at asking Mark as sold'],
  ])('shows 0 as an amount at %ipx', async (width, words) => {
    openCars(
      [
        makeInventoryCar({ ...zero, stage: 'listed', profit_kind: 'at_asking', days_held: 0 }),
      ],
      width,
    )

    await loaded()
    const row = width === PHONE ? phoneRow(/Camry/) : cellsOf(screen.getByRole('table'))[0]?.slice(2).join(' ')
    expect(row?.replaceAll(' /', '')).toContain(words)
  })

  it('shows a max bid, a sale and a lost price of 0', async () => {
    openCars(
      [
        makeInventoryCar({ id: 1, max_bid_cents: 0 }),
        makeInventoryCar({ id: 2, stage: 'sold', sale_date: '2026-11-18', sale_price_cents: 0 }),
        makeInventoryCar({ id: 3, stage: 'lost', lost_sold_for_cents: 0 }),
      ],
      DESK,
    )

    await loaded()
    const cells = screen.getAllByRole('table').flatMap(cellsOf)
    expect(cells.map((row) => row[4])).toEqual(['$0.00 / max bid', '$0.00', '$0.00 / went for'])
  })

  it('says what is missing, and only where it would be expected', async () => {
    const stages = ['bidding', 'bought', 'shipping', 'repair', 'listed', 'sold', 'lost'] as const
    openCars(
      stages.map((stage, index) =>
        makeInventoryCar({ id: index + 1, stage, max_bid_cents: null, sale_date: null }),
      ),
      DESK,
    )

    await loaded()
    const cells = screen.getAllByRole('table').flatMap(cellsOf)
    expect(cells.map((row) => row.slice(2, 6))).toEqual([
      ['', '', 'No max bid', 'Not known yet'],
      ['', '', '', 'Not known yet'],
      ['', '', '', 'Not known yet'],
      ['', '', '', 'Not known yet'],
      ['', '', 'No asking price', 'Not known yet'],
      ['', '', '', ''],
      ['', '', '', ''],
    ])
  })

  it('says what a profit is by its kind, not by the stage', async () => {
    openCars(
      [
        makeInventoryCar({
          stage: 'listed',
          asking_price_cents: null,
          profit_cents: 100,
          profit_kind: 'expected',
        }),
      ],
      DESK,
    )

    await loaded()
    expect(cellsOf(screen.getByRole('table'))[0]?.[5]).toBe('+$1.00 / expected')
  })
})

describe('what is next', () => {
  const soon = daysFromToday(3)
  const past = '2026-01-30'
  const alerts: [InventoryAlert, string][] = [
    [
      { kind: 'loan_overdue', date: null, amount_cents: 41200 },
      'Overdue loan payment / $412.00 for the whole loan',
    ],
    [
      { kind: 'loan_due', date: today(), amount_cents: 41200 },
      'Loan payment due today / $412.00 for the whole loan',
    ],
    [
      { kind: 'loan_due', date: daysFromToday(1), amount_cents: 41200 },
      'Loan payment due tomorrow / $412.00 for the whole loan',
    ],
    [
      { kind: 'loan_due', date: soon, amount_cents: 41200 },
      `Loan payment due ${formatDate(soon)} / $412.00 for the whole loan`,
    ],
    [{ kind: 'auction_soon', date: today(), amount_cents: null }, 'Auction today'],
    [{ kind: 'auction_soon', date: daysFromToday(1), amount_cents: null }, 'Auction tomorrow'],
    [{ kind: 'auction_passed', date: past, amount_cents: null }, 'Auction was Jan 30, 2026'],
    [{ kind: 'pickup', date: past, amount_cents: null }, 'Pickup deadline was Jan 30, 2026'],
    [{ kind: 'pickup', date: today(), amount_cents: null }, 'Pick up by today'],
    [{ kind: 'pickup', date: daysFromToday(1), amount_cents: null }, 'Pick up by tomorrow'],
    [{ kind: 'pickup', date: soon, amount_cents: null }, `Pick up by ${formatDate(soon)}`],
    [
      { kind: 'sold_loan_open', date: past, amount_cents: 125000 },
      'Loan not paid off / $1,250.00 still owed for this car',
    ],
    [{ kind: 'title', date: past, amount_cents: null }, 'Title not ticked off'],
    [
      { kind: 'repairs_over', date: null, amount_cents: 12000 },
      'Repairs above the estimate / Over by $120.00',
    ],
    [{ kind: 'listed_long', date: daysFromToday(-61), amount_cents: null }, 'Listed for 61 days'],
  ]

  it('is the alert, in words that say what its amount is, in place of the next step', async () => {
    openCars(
      alerts.map(([alert], index) => makeInventoryCar({ id: index + 1, stage: 'repair', alert })),
      DESK,
    )

    await loaded()
    expect(cellsOf(screen.getByRole('table')).map((row) => row[6])).toEqual(
      alerts.map(([, words]) => words),
    )
    expect(document.querySelectorAll('.car-next__alert')).toHaveLength(alerts.length)
  })

  it('has the same words on a phone', async () => {
    openCars(
      alerts.map(([alert], index) => makeInventoryCar({ id: index + 1, stage: 'repair', alert })),
      PHONE,
    )

    await loaded()
    expect([...document.querySelectorAll('.car-next')].map(text)).toEqual(
      alerts.map(([, words]) => words.replace(' /', '')),
    )
  })

  it('says "for the whole loan" at each car on one loan, and "for this car" at a sold one', async () => {
    const loan = { kind: 'loan_overdue', date: null, amount_cents: 41200 } as const
    openCars(
      [
        makeInventoryCar({ id: 1, stage: 'repair', alert: loan }),
        makeInventoryCar({ id: 2, stage: 'listed', alert: loan }),
        makeInventoryCar({
          id: 3,
          stage: 'sold',
          sale_date: '2026-11-18',
          alert: { kind: 'sold_loan_open', date: '2026-11-18', amount_cents: 300 },
        }),
      ],
      DESK,
    )

    await loaded()
    expect(screen.getAllByText('$412.00 for the whole loan')).toHaveLength(2)
    expect(screen.getAllByText('$3.00 still owed for this car')).toHaveLength(1)
  })
})

describe('the pictures of the cars', () => {
  const pictures = () => [...document.querySelectorAll('.car-picture')]
  const images = () => [...document.querySelectorAll<HTMLImageElement>('.car-picture img')]
  const three = [
    makeInventoryCar({ id: 1, model: 'Camry', stage: 'repair', photo_id: 40 }),
    makeInventoryCar({ id: 2, model: 'Prius', stage: 'repair' }),
    makeInventoryCar({ id: 3, model: 'Supra', stage: 'listed' }),
  ]

  it.each([PHONE, LAPTOP, DESK])('take no room at %ipx while no car has one', async (width) => {
    openCars(everyStage(), width)

    await loaded()
    expect(pictures()).toHaveLength(0)
  })

  it.each([PHONE, LAPTOP, DESK])('take room in every row at %ipx once any car has one', async (width) => {
    const { asked } = openCars(three, width)

    await loaded()
    expect(pictures()).toHaveLength(3)
    await waitFor(() => {
      expect(images().map((image) => image.getAttribute('src'))).toEqual(['/api/files/40/small'])
    })
    // The others have the icon. Screen readers skip them all.
    expect(pictures().map((each) => each.querySelector('svg') !== null)).toEqual([false, true, true])
    expect(pictures().every((each) => each.getAttribute('aria-hidden') === 'true')).toBe(true)

    // By the whole answer: a stage without any picture keeps the room.
    fireEvent.click(screen.getByRole('button', { name: 'Listed 1' }))
    expect(pictures()).toHaveLength(1)
    // Whether photos can be added is not asked.
    expect(asked().filter((address) => address.includes('photos'))).toEqual([])
  })

  it('say when one failed, and are tried again when the list loads again', async () => {
    const { replies } = openCars(three, DESK)

    await loaded()
    await waitFor(() => {
      expect(images()).toHaveLength(1)
    })
    const [image] = images()
    if (!image) throw new Error('No image')
    fireEvent.error(image)
    expect(pictures()[0]?.textContent).toBe('Failed')
    expect(images()).toHaveLength(0)

    replies['GET /api/inventory?q=toyota'] = () => jsonResponse(200, three.map((car) => ({ ...car })))
    fireEvent.change(screen.getByLabelText('Search cars'), { target: { value: 'toyota' } })
    await waitFor(() => {
      expect(images()).toHaveLength(1)
    })
    expect(pictures()[0]?.textContent).toBe('')
  })

  it('load six at a time', async () => {
    openCars(
      Array.from({ length: 8 }, (_, i) =>
        makeInventoryCar({ id: i + 1, stage: 'repair', photo_id: i + 100 }),
      ),
      PHONE,
    )

    await loaded()
    await waitFor(() => {
      expect(images()).toHaveLength(6)
    })
    const [first] = images()
    if (!first) throw new Error('No image')
    fireEvent.load(first)
    expect(images()).toHaveLength(7)
  })
})

describe('searching, filtering and failing', () => {
  it('never sends the stage, and counts all cars of the answer', async () => {
    const { asked } = openCars(everyStage(), DESK, '/cars?stage=repair')

    await loaded()
    fireEvent.click(screen.getByRole('button', { name: 'Listed 1' }))
    expect(screen.getByRole('button', { name: 'All 7' })).toBeDefined()
    expect(asked().filter((address) => address.startsWith('/api/inventory'))).toEqual([
      '/api/inventory',
    ])
    // Nor is the old address asked.
    expect(asked().filter((address) => address.startsWith('/api/cars'))).toEqual([])
  })

  it('never shows an older search that answers last', async () => {
    const { replies } = openCars(everyStage(), DESK)
    const answers: Record<string, (response: Response) => void> = {}
    for (const q of ['slow', 'quick']) {
      replies[`GET /api/inventory?q=${q}`] = () =>
        new Promise<Response>((resolve) => {
          answers[q] = resolve
        })
    }
    await loaded()
    const type = async (q: string) => {
      fireEvent.change(screen.getByLabelText('Search cars'), { target: { value: q } })
      await waitFor(() => {
        expect(answers[q]).toBeDefined()
      })
    }
    await type('slow')
    await type('quick')
    await act(async () => {
      answers.quick?.(jsonResponse(200, [makeInventoryCar({ id: 31, model: 'Quick' })]))
      await Promise.resolve()
    })
    expect(await screen.findByRole('link', { name: '2018 Toyota Quick' })).toBeDefined()
    await act(async () => {
      answers.slow?.(jsonResponse(200, [makeInventoryCar({ id: 32, model: 'Slow' })]))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.queryByRole('link', { name: '2018 Toyota Slow' })).toBeNull()
    expect(screen.getByRole('link', { name: '2018 Toyota Quick' })).toBeDefined()
  })

  it.each([PHONE, DESK])('shows no figure at %ipx when the first load fails, and tries again', async (width) => {
    const { replies } = openCars([], width)
    replies['GET /api/inventory'] = () => jsonResponse(500, {})

    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByText('Could not load')).toBeDefined()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()
    expect(text(screen.getByRole('main'))).not.toContain('$')

    replies['GET /api/inventory'] = () => jsonResponse(200, everyStage())
    fireEvent.click(retry)
    expect(await screen.findByRole('region', { name: 'In progress 5' })).toBeDefined()
    expect(screen.queryByText('Could not load')).toBeNull()
  })

  it('keeps the last list under the message when a search fails', async () => {
    const { replies } = openCars(everyStage(), DESK)
    replies['GET /api/inventory?q=ford'] = () => jsonResponse(500, {})

    await loaded()
    fireEvent.change(screen.getByLabelText('Search cars'), { target: { value: 'ford' } })
    expect(await screen.findByText('Could not load')).toBeDefined()
    expect(screen.getByRole('link', { name: '2018 Ford F-150' })).toBeDefined()
  })

  it('says in one line of a panel that there is no car, no match, or none in the stage', async () => {
    openCars([], DESK)

    const none = await screen.findByRole('region', { name: 'No cars yet' })
    expect(within(none).getByText('Add a car you are bidding on, or one you already have.')).toBeDefined()
    expect(within(none).getByRole('link', { name: 'Add your first car' }).getAttribute('href')).toBe(
      '/cars/new',
    )
    cleanup()

    openCars([makeInventoryCar()], DESK, '/cars?stage=sold')
    const stage = await screen.findByRole('region', { name: 'Sold' })
    expect(within(stage).getByText('No cars in this stage')).toBeDefined()
    cleanup()

    const again = openCars([makeInventoryCar()], DESK, '/cars?q=zzz')
    again.replies['GET /api/inventory?q=zzz'] = () => jsonResponse(200, [])
    const match = await screen.findByRole('region', { name: 'Cars' })
    expect(within(match).getByText('No cars match your search')).toBeDefined()
  })
})

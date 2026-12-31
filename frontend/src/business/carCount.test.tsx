import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CountedCar, DealerCount, DealerLicense } from '../api/dealer.ts'
import App from '../App.tsx'
import { jsonResponse, sentBody, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const YEAR = { year: 2026, total_cents: 0, months: [], categories: [], payments: [] }

/** A made-up car with one record, bought in the 12 months. */
const bought = (id: number): CountedCar => ({
  vin: `5YJ3E1EA0KF${String(100000 + id)}`,
  records: [
    {
      id,
      name: `2017 Mazda MX-5 Club ${String(id)}`,
      purchase_date: '2026-03-03',
      sale_date: null,
      purchase_in_period: true,
      sale_in_period: false,
    },
  ],
})

const countOf = (cars: CountedCar[]): DealerCount => ({
  today: '2026-12-30',
  first_day: '2025-12-30',
  count: cars.length,
  cars,
})

/** Three cars: one bought again, one without a VIN, one bought before the 12 months and sold. */
const THREE = countOf([
  {
    vin: '1FTEW1E50KFA00042',
    records: [
      {
        id: 7,
        name: '2019 Ford F-150 Lariat SuperCrew 4x4 with a very long made-up trim name',
        purchase_date: '2026-09-14',
        sale_date: null,
        purchase_in_period: true,
        sale_in_period: false,
      },
      {
        id: 3,
        name: '2019 Ford F-150 Lariat',
        purchase_date: '2026-03-03',
        sale_date: '2026-05-01',
        purchase_in_period: true,
        sale_in_period: true,
      },
    ],
  },
  {
    vin: null,
    records: [
      {
        id: 5,
        name: '2008 Honda Fit',
        purchase_date: '2026-06-02',
        sale_date: null,
        purchase_in_period: true,
        sale_in_period: false,
      },
    ],
  },
  {
    vin: '2T1BURHE0JC000101',
    records: [
      {
        id: 2,
        name: '2018 Toyota Corolla LE',
        purchase_date: '2025-10-02',
        sale_date: '2026-01-15',
        purchase_in_period: false,
        sale_in_period: true,
      },
    ],
  },
])

const NO_LICENSE: DealerLicense = { number: null, expiry_date: null }
const LICENSE = { number: 'VI-0000123', expiry_date: '2027-03-31' }
/** A date that has passed is shown as the date, without a word about it. */
const PAST_LICENSE = { number: 'VI-0000123', expiry_date: '2020-01-31' }

type Replies = Record<string, () => Response | Promise<Response>>

function open(path: string, answers: Replies = {}) {
  const replies: Replies = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/overhead/year': () => jsonResponse(200, YEAR),
    'GET /api/dealer-count': () => jsonResponse(200, THREE),
    'GET /api/dealer-license': () => jsonResponse(200, NO_LICENSE),
    ...answers,
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', path)
  render(<App />)
  return { replies, fetchMock }
}

const failure = () => jsonResponse(500, { detail: 'Internal Server Error' })

/** An answer that waits until it is given. */
function held() {
  let give: (response: Response) => void = () => undefined
  return {
    reply: () =>
      new Promise<Response>((resolve) => {
        give = resolve
      }),
    give: (response: Response) => {
      give(response)
    },
  }
}

const row = () => screen.getByRole('link', { name: /^(Car count|Dealer license)/ })
const NO_VALUE = 'Car countDifferent cars bought or sold in the last 12 months'

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

/** How many requests of a method were sent for the license. */
const requests = (fetchMock: ReturnType<typeof stubApi>, method: string) =>
  fetchMock.mock.calls.filter(
    ([path, init]) => path === '/api/dealer-license' && init?.method === method,
  ).length

describe('the car count row on Business', () => {
  it('shows the count without a license, under Overhead', async () => {
    open('/business')

    const link = await screen.findByRole('link', { name: /^Car count.*3$/ })
    expect(link.textContent).toBe(`${NO_VALUE}3`)
    expect(link.getAttribute('href')).toBe('/business/car-count')
    const list = link.closest('ul')
    if (!list) throw new Error('Expected the panel')
    expect(within(list).getAllByRole('link').map((each) => each.getAttribute('href'))).toEqual([
      '/business/reports',
      '/business/overhead',
      '/business/car-count',
    ])
  })

  it('shows the expiry date with a license, as only the date', async () => {
    open('/business', { 'GET /api/dealer-license': () => jsonResponse(200, PAST_LICENSE) })

    const link = await screen.findByRole('link', { name: /^Dealer license.*2020$/ })
    expect(link.textContent).toBe('Dealer licenseExpiry dateJan 31, 2020')
    expect(link.getAttribute('href')).toBe('/business/car-count')
  })

  it('shows no value until both answers are there', async () => {
    const license = held()
    open('/business', { 'GET /api/dealer-license': license.reply })

    await screen.findByRole('link', { name: /Overhead.*\$0\.00/ })
    expect(row().textContent).toBe(NO_VALUE)

    license.give(jsonResponse(200, LICENSE))
    await waitFor(() => {
      expect(row().textContent).toBe('Dealer licenseExpiry dateMar 31, 2027')
    })
  })

  it.each([
    ['GET /api/dealer-count', 'Could not load the car count'],
    ['GET /api/dealer-license', 'Could not load the dealer license'],
  ])('still opens when %s fails, and says so with Try again', async (request, title) => {
    let fail = true
    const { replies } = open('/business')
    const answer = replies[request]
    if (!answer) throw new Error(`No reply for ${request}`)
    replies[request] = () => (fail ? failure() : answer())
    cleanup()
    render(<App />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(title)
    expect(row().getAttribute('href')).toBe('/business/car-count')
    expect(row().textContent).toBe(NO_VALUE)

    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(row().textContent).toBe(`${NO_VALUE}3`)
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

const figure = () =>
  screen.getByText('Different cars bought or sold in the last 12 months').closest('dl')

const counted = () => screen.getByRole('region', { name: 'Cars counted' })

describe('the car count screen', () => {
  it.each([0, 1, 3, 12])('looks the same with %i cars but for the number', async (n) => {
    const cars = Array.from({ length: n }, (_, i) => bought(i + 1))
    open('/business/car-count', { 'GET /api/dealer-count': () => jsonResponse(200, countOf(cars)) })

    await screen.findByText('Different cars bought or sold in the last 12 months')
    expect(figure()?.textContent).toBe(
      `Different cars bought or sold in the last 12 months${String(n)}` +
        'From Dec 30, 2025 to Dec 30, 2026, both included.',
    )
    expect(figure()?.outerHTML.replace(`>${String(n)}<`, '>N<')).toBe(
      '<dl class="figure"><dt>Different cars bought or sold in the last 12 months</dt>' +
        '<dd class="figure__value">N</dd><dd class="figure__note">From <span class="day">' +
        'Dec 30, 2025</span> to <span class="day">Dec 30, 2026</span>, both included.</dd></dl>',
    )
    if (n === 0) {
      expect(counted().textContent).toBe('Cars countedNo cars bought or sold in the last 12 months')
    } else {
      expect(within(counted()).getAllByRole('link')).toHaveLength(n)
    }
  })

  it('lists the cars in the API’s order, a car bought again together and counted once', async () => {
    open('/business/car-count')

    await screen.findByRole('region', { name: 'Cars counted' })
    expect(figure()?.textContent).toContain('months3From')
    const records = within(counted()).getAllByRole('link')
    expect(records.map((record) => [record.textContent, record.getAttribute('href')])).toEqual([
      [
        '2019 Ford F-150 Lariat SuperCrew 4x4 with a very long made-up trim name' +
          'Bought Sep 14, 2026',
        '/cars/7',
      ],
      ['2019 Ford F-150 LariatBought Mar 3, 2026 · Sold May 1, 2026', '/cars/3'],
      ['2008 Honda FitBought Jun 2, 2026', '/cars/5'],
      [
        '2018 Toyota Corolla LEBought Oct 2, 2025, before the 12 months · Sold Jan 15, 2026',
        '/cars/2',
      ],
    ])
    // Three cars in one panel: the one bought again holds both its records under its VIN.
    const [panel] = within(counted()).getAllByRole('list')
    if (!panel) throw new Error('Expected the panel')
    const cars = [...panel.children]
    expect(cars).toHaveLength(3)
    const again = within(counted()).getByRole('list', {
      name: 'VIN 1FTEW1E50KFA00042, one car, counted once',
    })
    expect(within(again).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/cars/7',
      '/cars/3',
    ])
    // The record without a VIN is its own car, with no VIN line.
    expect(cars[1]?.textContent).toBe('2008 Honda FitBought Jun 2, 2026')
  })

  it('opens the car of a record', async () => {
    const { replies } = open('/business/car-count')
    replies['GET /api/cars/5'] = failure

    fireEvent.click(await screen.findByRole('link', { name: /^2008 Honda Fit/ }))

    expect(window.location.pathname).toBe('/cars/5')
  })

  it('says what the law says, with the statute in a new tab', async () => {
    open('/business/car-count')

    const law = await screen.findByRole('region', { name: 'What the law says' })
    expect(within(law).getByText(/^Florida Statute 320\.27 presumes/).textContent).toBe(
      'Florida Statute 320.27 presumes that someone who buys, sells or deals in three or more' +
        ' motor vehicles in any 12 months is in the business of a dealer. It says the same about' +
        ' offering three or more for sale, and it has exceptions. The app only counts cars bought' +
        ' or sold. This is information, not legal advice.',
    )
    const link = within(law).getByRole('link', { name: 'Florida Statute 320.27' })
    expect(link.getAttribute('href')).toBe('https://m.flsenate.gov/Statutes/320.27')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('shows a failed count with Try again, and the rest of the screen', async () => {
    let fail = true
    open('/business/car-count', {
      'GET /api/dealer-count': () => (fail ? failure() : jsonResponse(200, THREE)),
    })

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load the car count',
    )
    expect(screen.queryByText('Different cars bought or sold in the last 12 months')).toBeNull()
    expect(screen.getByRole('region', { name: 'What the law says' })).toBeDefined()
    expect(await screen.findByRole('button', { name: 'Add a dealer license' })).toBeDefined()

    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Cars counted' })).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a failed license with Try again', async () => {
    let fail = true
    open('/business/car-count', {
      'GET /api/dealer-license': () => (fail ? failure() : jsonResponse(200, LICENSE)),
    })

    const section = await screen.findByRole('region', { name: 'Dealer license' })
    expect((await within(section).findByRole('alert')).textContent).toContain(
      'Could not load the dealer license',
    )
    expect(within(section).queryByRole('button', { name: 'Add a dealer license' })).toBeNull()

    fail = false
    fireEvent.click(within(section).getByRole('button', { name: 'Try again' }))
    expect(await within(section).findByRole('button', { name: 'Edit' })).toBeDefined()
  })
})

/** Every text a person can read or hear that is in the page now. */
function texts(): string {
  const named = [...document.querySelectorAll('[aria-label], [title], [placeholder]')]
  const attributes = named.flatMap((element) =>
    ['aria-label', 'title', 'placeholder'].map((name) => element.getAttribute(name) ?? ''),
  )
  return [document.title, document.body.textContent, ...attributes].join('\n')
}

describe('the words of the car count', () => {
  it('never give a verdict', async () => {
    const seen: string[] = []
    const { replies } = open('/business', {
      'GET /api/dealer-license': () => jsonResponse(200, PAST_LICENSE),
    })
    await screen.findByRole('link', { name: /^Dealer license/ })
    seen.push(texts())

    fireEvent.click(row())
    const section = await screen.findByRole('region', { name: 'Dealer license' })
    await screen.findByRole('region', { name: 'Cars counted' })
    expect(within(section).getByText('Jan 31, 2020')).toBeDefined()
    seen.push(texts())

    fireEvent.click(within(section).getByRole('button', { name: 'Edit' }))
    seen.push(texts())

    replies['DELETE /api/dealer-license'] = () => new Response(null, { status: 204 })
    replies['GET /api/dealer-license'] = () => jsonResponse(200, NO_LICENSE)
    replies['GET /api/dealer-count'] = () => jsonResponse(200, countOf([]))
    fireEvent.click(screen.getByRole('button', { name: 'Remove dealer license' }))
    await screen.findByText('Removed the dealer license')
    await screen.findByText('No cars bought or sold in the last 12 months')
    seen.push(texts())

    fireEvent.click(await screen.findByRole('button', { name: 'Add a dealer license' }))
    seen.push(texts())

    replies['GET /api/dealer-count'] = failure
    replies['GET /api/dealer-license'] = failure
    cleanup()
    render(<App />)
    await screen.findByText('Could not load the dealer license')
    await screen.findByText('Could not load the car count')
    seen.push(texts())

    window.history.replaceState(null, '', '/business')
    cleanup()
    render(<App />)
    await screen.findByText('Could not load the car count or the dealer license')
    seen.push(texts())

    const all = seen.join('\n')
    expect(all).toContain('This is information, not legal advice.')
    for (const word of ['limit', 'allowed', 'illegal', 'expired', 'required', 'need']) {
      expect(all).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'))
    }
  })
})

describe('the dealer license', () => {
  it('adds one, then the focus goes to Edit in place of Add', async () => {
    const { replies, fetchMock } = open('/business/car-count')
    const add = await screen.findByRole('button', { name: 'Add a dealer license' })
    add.focus()
    fireEvent.click(add)
    const sheet = screen.getByRole('dialog', { name: 'Add a dealer license' })

    type('Number', ' VI-0000123 ')
    type('Expiry date', '2027-03-31')
    replies['PUT /api/dealer-license'] = () => jsonResponse(200, LICENSE)
    replies['GET /api/dealer-license'] = () => jsonResponse(200, LICENSE)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Saved the dealer license')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sentBody(fetchMock, 'PUT /api/dealer-license')).toEqual({
      number: ' VI-0000123 ',
      expiry_date: '2027-03-31',
    })
    const section = screen.getByRole('region', { name: 'Dealer license' })
    await waitFor(() => {
      expect(section.querySelector('dl')?.textContent).toBe(
        'NumberVI-0000123Expiry dateMar 31, 2027',
      )
    })
    await waitFor(() => {
      expect(document.activeElement).toBe(within(section).getByRole('button', { name: 'Edit' }))
    })
  })

  it('changes one, and the focus goes back to Edit', async () => {
    const { replies, fetchMock } = open('/business/car-count', {
      'GET /api/dealer-license': () => jsonResponse(200, LICENSE),
    })
    const edit = await screen.findByRole('button', { name: 'Edit' })
    edit.focus()
    fireEvent.click(edit)
    const sheet = screen.getByRole('dialog', { name: 'Edit dealer license' })
    expect(within(sheet).getByLabelText<HTMLInputElement>('Number').value).toBe('VI-0000123')
    expect(within(sheet).getByLabelText<HTMLInputElement>('Expiry date').value).toBe('2027-03-31')

    type('Expiry date', '2029-03-31')
    const changed = { ...LICENSE, expiry_date: '2029-03-31' }
    replies['PUT /api/dealer-license'] = () => jsonResponse(200, changed)
    replies['GET /api/dealer-license'] = () => jsonResponse(200, changed)
    const save = within(sheet).getByRole('button', { name: 'Save' })
    save.focus()
    fireEvent.click(save)

    expect(await screen.findByText('Saved the dealer license')).toBeDefined()
    expect(sentBody(fetchMock, 'PUT /api/dealer-license')).toEqual(changed)
    expect(await screen.findByText('Mar 31, 2029')).toBeDefined()
    await waitFor(() => {
      expect(document.activeElement).toBe(edit)
    })
  })

  it('goes back to what opened the sheet when it is closed', async () => {
    open('/business/car-count')
    const add = await screen.findByRole('button', { name: 'Add a dealer license' })
    add.focus()
    fireEvent.click(add)
    const sheet = screen.getByRole('dialog', { name: 'Add a dealer license' })
    const close = within(sheet).getByRole('button', { name: 'Close' })
    close.focus()
    fireEvent.click(close)

    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => {
      expect(document.activeElement).toBe(add)
    })
  })

  it('removes it without asking, Undo saves it again, and the focus goes to Add', async () => {
    const { replies, fetchMock } = open('/business/car-count', {
      'GET /api/dealer-license': () => jsonResponse(200, LICENSE),
    })
    const edit = await screen.findByRole('button', { name: 'Edit' })
    edit.focus()
    fireEvent.click(edit)
    const sheet = screen.getByRole('dialog', { name: 'Edit dealer license' })
    replies['DELETE /api/dealer-license'] = () => new Response(null, { status: 204 })
    replies['GET /api/dealer-license'] = () => jsonResponse(200, NO_LICENSE)
    const remove = within(sheet).getByRole('button', { name: 'Remove dealer license' })
    remove.focus()
    fireEvent.click(remove)

    expect(await screen.findByText('Removed the dealer license')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(requests(fetchMock, 'DELETE')).toBe(1)
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Add a dealer license' }),
      )
    })

    replies['PUT /api/dealer-license'] = () => jsonResponse(200, LICENSE)
    replies['GET /api/dealer-license'] = () => jsonResponse(200, LICENSE)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Mar 31, 2027')).toBeDefined()
    expect(sentBody(fetchMock, 'PUT /api/dealer-license')).toEqual(LICENSE)
  })

  /** Opens the screen with a license, and presses Edit once it is there. */
  async function openEdit() {
    const { replies } = open('/business/car-count', {
      'GET /api/dealer-license': () => jsonResponse(200, LICENSE),
    })
    const edit = await screen.findByRole('button', { name: 'Edit' })
    edit.focus()
    fireEvent.click(edit)
    return { replies, edit }
  }

  /** The same, with Edit pressed before the effects of the render that shows it have run. */
  async function openEditEarly() {
    const { replies } = open('/business/car-count', {
      'GET /api/dealer-license': () => jsonResponse(200, LICENSE),
    })
    // Runs right after React put Edit on the page, before the effects of that same render.
    const edit = await new Promise<HTMLElement>((resolve) => {
      const watch = new MutationObserver(() => {
        const button = screen.queryByRole('button', { name: 'Edit' })
        if (button === null) return
        watch.disconnect()
        button.focus()
        fireEvent.click(button)
        resolve(button)
      })
      watch.observe(document.body, { childList: true, subtree: true })
    })
    await screen.findByRole('dialog', { name: 'Edit dealer license' })
    return { replies, edit }
  }

  /** Saves another expiry date in the open sheet, and waits until the page shows it. */
  async function saveChange(replies: Replies) {
    const sheet = screen.getByRole('dialog', { name: 'Edit dealer license' })
    const changed = { ...LICENSE, expiry_date: '2029-03-31' }
    replies['PUT /api/dealer-license'] = () => jsonResponse(200, changed)
    replies['GET /api/dealer-license'] = () => jsonResponse(200, changed)
    type('Expiry date', '2029-03-31')
    const save = within(sheet).getByRole('button', { name: 'Save' })
    save.focus()
    fireEvent.click(save)
    expect(await screen.findByText('Mar 31, 2029')).toBeDefined()
  }

  /** Removes the license in the open sheet, and gives the button that takes the place of Edit. */
  async function removeLicense(replies: Replies) {
    const sheet = screen.getByRole('dialog', { name: 'Edit dealer license' })
    replies['DELETE /api/dealer-license'] = () => new Response(null, { status: 204 })
    replies['GET /api/dealer-license'] = () => jsonResponse(200, NO_LICENSE)
    const remove = within(sheet).getByRole('button', { name: 'Remove dealer license' })
    remove.focus()
    fireEvent.click(remove)
    return screen.findByRole('button', { name: 'Add a dealer license' })
  }

  it('goes back to Edit after saving, also when it was pressed before the effects ran', async () => {
    const { replies, edit } = await openEditEarly()

    await saveChange(replies)

    await waitFor(() => {
      expect(document.activeElement).toBe(edit)
    })
  })

  it('goes to Add after removing, also when Edit was pressed before the effects ran', async () => {
    const { replies } = await openEditEarly()

    const add = await removeLicense(replies)

    await waitFor(() => {
      expect(document.activeElement).toBe(add)
    })
  })

  describe('and the page', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    /** Whether the browser shows the focus: after a key it does, after a tap it does not. */
    function showFocus(shows: boolean) {
      const matches = Object.getOwnPropertyDescriptor(Element.prototype, 'matches')?.value as (
        this: Element,
        selector: string,
      ) => boolean
      vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
        this: Element,
        selector: string,
      ) {
        return selector === ':focus-visible' ? shows : matches.call(this, selector)
      })
    }

    /** Saves or removes, and says what got the focus back, and what scrolled. */
    async function finish(how: 'saving' | 'removing') {
      const { replies, edit } = await openEdit()
      const focus = vi.spyOn(HTMLElement.prototype, 'focus')
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
      let target = edit
      if (how === 'saving') await saveChange(replies)
      else target = await removeLicense(replies)
      await waitFor(() => {
        expect(document.activeElement).toBe(target)
      })
      expect(focus.mock.contexts.at(-1)).toBe(target)
      expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }])
      return { target, scroll }
    }

    it.each(['saving', 'removing'] as const)(
      'stay where they are after %s with a tap',
      async (how) => {
        showFocus(false)

        const { scroll } = await finish(how)

        expect(scroll).not.toHaveBeenCalled()
      },
    )

    it.each(['saving', 'removing'] as const)(
      'scroll just enough to show the button after %s with a key',
      async (how) => {
        showFocus(true)

        const { target, scroll } = await finish(how)

        expect(scroll).toHaveBeenCalledOnce()
        expect(scroll.mock.contexts[0]).toBe(target)
        expect(scroll.mock.calls[0]).toEqual([{ block: 'nearest' }])
      },
    )
  })

  it('asks for both fields before it sends anything', async () => {
    const { fetchMock } = open('/business/car-count')
    fireEvent.click(await screen.findByRole('button', { name: 'Add a dealer license' }))
    const sheet = screen.getByRole('dialog', { name: 'Add a dealer license' })
    const number = within(sheet).getByLabelText('Number')
    const expiry = within(sheet).getByLabelText('Expiry date')

    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(number.getAttribute('aria-invalid')).toBe('true')
    expect(expiry.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(number)

    type('Number', 'VI-0000123')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(number.getAttribute('aria-invalid')).toBe('false')
    expect(expiry.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(expiry)
    expect(requests(fetchMock, 'PUT')).toBe(0)
  })

  it('shows the API’s errors at their fields, and keeps the sheet and what was typed', async () => {
    const { replies } = open('/business/car-count')
    fireEvent.click(await screen.findByRole('button', { name: 'Add a dealer license' }))
    const sheet = screen.getByRole('dialog', { name: 'Add a dealer license' })
    const long = 'X'.repeat(51)
    type('Number', long)
    type('Expiry date', '2099-01-01')
    replies['PUT /api/dealer-license'] = () =>
      jsonResponse(422, {
        detail: [
          { loc: ['body', 'number'], msg: 'Value error, At most 50 characters' },
          { loc: ['body', 'expiry_date'], msg: 'Value error, Must be from 2000 to 2036-12-30' },
        ],
      })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    const number = within(sheet).getByLabelText<HTMLInputElement>('Number')
    const expiry = within(sheet).getByLabelText<HTMLInputElement>('Expiry date')
    await waitFor(() => {
      expect(number.getAttribute('aria-invalid')).toBe('true')
    })
    const errorOf = (input: HTMLElement) =>
      document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent
    expect(errorOf(number)).toBe('At most 50 characters')
    expect(errorOf(expiry)).toBe('Must be from 2000 to 2036-12-30')
    expect(within(sheet).queryByText('Not saved')).toBeNull()
    expect(number.value).toBe(long)
    expect(expiry.value).toBe('2099-01-01')
    expect(document.activeElement).toBe(number)
  })

  it('keeps the sheet and what was typed when saving fails', async () => {
    const { replies } = open('/business/car-count')
    fireEvent.click(await screen.findByRole('button', { name: 'Add a dealer license' }))
    const sheet = screen.getByRole('dialog', { name: 'Add a dealer license' })
    type('Number', 'VI-0000123')
    type('Expiry date', '2027-03-31')
    replies['PUT /api/dealer-license'] = failure
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect((await within(sheet).findByRole('alert')).textContent).toContain('Not saved')
    expect(screen.getByRole('dialog', { name: 'Add a dealer license' })).toBe(sheet)
    expect(within(sheet).getByLabelText<HTMLInputElement>('Number').value).toBe('VI-0000123')
    expect(within(sheet).getByLabelText<HTMLInputElement>('Expiry date').value).toBe('2027-03-31')
  })

  it('sends one save for two quick presses', async () => {
    const { replies, fetchMock } = open('/business/car-count')
    fireEvent.click(await screen.findByRole('button', { name: 'Add a dealer license' }))
    const sheet = screen.getByRole('dialog', { name: 'Add a dealer license' })
    type('Number', 'VI-0000123')
    type('Expiry date', '2027-03-31')
    const answer = held()
    replies['PUT /api/dealer-license'] = answer.reply
    const save = within(sheet).getByRole('button', { name: 'Save' })
    fireEvent.click(save)
    fireEvent.click(save)

    await waitFor(() => {
      expect(requests(fetchMock, 'PUT')).toBe(1)
    })
    answer.give(jsonResponse(200, LICENSE))
    expect(await screen.findByText('Saved the dealer license')).toBeDefined()
    expect(requests(fetchMock, 'PUT')).toBe(1)
  })

  it('stays on Remove while it waits and when it fails, and a second press sends nothing', async () => {
    const { replies, fetchMock } = open('/business/car-count', {
      'GET /api/dealer-license': () => jsonResponse(200, LICENSE),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const sheet = screen.getByRole('dialog', { name: 'Edit dealer license' })
    const answer = held()
    replies['DELETE /api/dealer-license'] = answer.reply
    const remove = within(sheet).getByRole('button', { name: 'Remove dealer license' })
    remove.focus()
    fireEvent.click(remove)
    fireEvent.click(remove)

    await waitFor(() => {
      expect(remove.getAttribute('aria-disabled')).toBe('true')
    })
    expect(remove.hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(remove)
    expect(requests(fetchMock, 'DELETE')).toBe(1)

    answer.give(jsonResponse(409, { detail: 'Made-up conflict' }))
    expect(await within(sheet).findByText('Not removed')).toBeDefined()
    expect(remove.getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(remove)
    expect(screen.getByRole('dialog', { name: 'Edit dealer license' })).toBe(sheet)
  })
})

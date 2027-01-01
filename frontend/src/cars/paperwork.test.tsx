import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CarDetail } from '../api/cars.ts'
import type { ChecklistItem, Paperwork, PaperworkEntry } from '../api/paperwork.ts'
import App from '../App.tsx'
import { today } from '../format/date.ts'
import { jsonResponse, makeCar, makeResults, sentBody, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

// All made up: no real car, lender or person.
const repairCar = makeCar({
  stage: 'repair',
  stage_date: '2026-11-12',
  purchase_price_cents: 900000,
  purchase_date: '2026-11-01',
  title_type: 'clean',
})

const soldSalvageCar = makeCar({
  ...repairCar,
  title_type: 'salvage',
  stage: 'sold',
  sale_price_cents: 1150000,
  sale_date: '2026-12-01',
})

/** An item of the checklist as the API sends it: belonging, not ticked off, without a note. */
function item(key: ChecklistItem, fields: Partial<PaperworkEntry> = {}): PaperworkEntry {
  return { id: null, item: key, name: null, belongs: true, state: 'missing', date: null, note: null, ...fields }
}

/** An item the owner added. */
function own(id: number, name: string, fields: Partial<PaperworkEntry> = {}): PaperworkEntry {
  return { id, item: null, name, belongs: true, state: 'missing', date: null, note: null, ...fields }
}

/** The list with the API's count: belonging, and neither done nor marked as not needed. */
function listOf(...items: PaperworkEntry[]): Paperwork {
  return {
    items,
    missing: items.filter((entry) => entry.belongs && entry.state === 'missing').length,
  }
}

const ALL_TWELVE: ChecklistItem[] = [
  'purchase_bill_of_sale',
  'title_received',
  'damage_photos',
  'parts_receipts',
  'rebuilt_inspection',
  'rebuilt_title',
  'lien_release',
  'title_ready',
  'sale_bill_of_sale',
  'title_signed_over',
  'plate_removed',
  'notice_of_sale',
]

/** "Shown as" in docs/domain.md, in its order. */
const NAMES = [
  'Bill of sale from the auction or seller',
  'Title received',
  'Photos of the damage, before repairs',
  'Receipts for major parts',
  'Rebuilt inspection passed',
  'Rebuilt title received',
  'Lien released by the lender',
  'Title ready to sign over',
  'Bill of sale to the buyer',
  'Title signed over, with price and odometer',
  'License plate removed',
  'Notice of sale filed (HSMV 82050)',
]

const cleanList = listOf(item('purchase_bill_of_sale'), item('title_received'))

type Reply = () => Response | Promise<Response>

/** The car page with this paperwork list. Change the replies between steps. */
function openPaperwork(car: CarDetail = repairCar, paperwork: Reply = reply(cleanList)) {
  const replies: Record<string, Reply> = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/cars/1': () => jsonResponse(200, car),
    'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
    'GET /api/cars/1/expenses': () =>
      jsonResponse(200, {
        expenses: [],
        categories: [],
        spent_cents: 0,
        refunded_cents: 0,
        total_cents: 0,
      }),
    'GET /api/cars/1/comparison': () => jsonResponse(200, { saved_estimates: false, groups: [] }),
    'GET /api/cars/1/offers': () => jsonResponse(200, { break_even_cents: null, offers: [] }),
    'GET /api/loans': () =>
      jsonResponse(200, {
        loans: [],
        owed_cents: 0,
        due_this_month_cents: 0,
        interest_paid_this_year_cents: 0,
      }),
    'GET /api/cars/1/paperwork': paperwork,
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  return { replies, fetchMock }
}

const reply = (paperwork: Paperwork) => () => jsonResponse(200, paperwork)

/** A reply that waits until it is let go. */
function held(response: () => Response = () => jsonResponse(200, cleanList)) {
  let release: (() => void) | undefined
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    reply: async () => {
      await ready
      return response()
    },
    release: () => {
      release?.()
    },
  }
}

const findSection = () => screen.findByRole('region', { name: 'Paperwork' })
const section = () => screen.getByRole('region', { name: 'Paperwork' })

/** The rows as their name and the lines under it, joined by " | ". */
const rows = () =>
  [...section().querySelectorAll('.paperwork-row__open')].map((row) =>
    [...row.children].map((line) => line.textContent).join(' | '),
  )

/** The row that opens an item's sheet, by the item's name. */
const row = (name: string) => {
  const found = [...section().querySelectorAll<HTMLElement>('.paperwork-row__open')].find(
    (each) => each.querySelector('.paperwork-row__name')?.textContent === name,
  )
  if (!found) throw new Error(`No row ${name}`)
  return found
}

const doneButton = (name: string) => screen.getByRole('button', { name: `Done, ${name}` })
const count = () => section().querySelector('.paperwork-count')?.textContent
const lastToast = () => screen.getAllByRole('status').at(-1)?.textContent ?? ''
const calls = (fetchMock: ReturnType<typeof stubApi>, method: string, path: string) =>
  fetchMock.mock.calls.filter(([p, init]) => p === path && (init?.method ?? 'GET') === method)

describe('the paperwork part of the car page', () => {
  it('stands after Loan and before Progress, when there are no photos', async () => {
    openPaperwork()

    await findSection()
    await waitFor(() => {
      const right = [...document.querySelectorAll('.car__column:last-child > section')]
      const names = right.map((part) => part.querySelector('h2')?.textContent ?? null)
      expect(names.slice(0, 3)).toEqual(['Loan', 'Paperwork', 'Progress'])
    })
  })

  it.each(['bidding', 'lost'] as const)('is not there and asks nothing in %s', async (stage) => {
    const fetchMock = stubApi({
      'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
      'GET /api/cars/1': () => jsonResponse(200, makeCar({ stage })),
    })
    window.history.replaceState(null, '', '/cars/1')
    render(<App />)

    expect(await screen.findByRole('region', { name: 'Progress' })).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Paperwork' })).toBeNull()
    expect(fetchMock.mock.calls.some(([path]) => path.includes('paperwork'))).toBe(false)
  })

  it('lists a clean car’s two items with how many are not ticked off', async () => {
    openPaperwork()

    await findSection()
    expect(await within(section()).findByText('2 not ticked off')).toBeDefined()
    expect(rows()).toEqual([
      'Bill of sale from the auction or seller | Not ticked off',
      'Title received | Not ticked off',
    ])
  })

  it('lists a salvage car’s items in the API’s order', async () => {
    openPaperwork(
      { ...repairCar, title_type: 'salvage' },
      reply(listOf(...ALL_TWELVE.slice(0, 6).map((key) => item(key)))),
    )

    await within(await findSection()).findByText('6 not ticked off')
    expect(rows().map((each) => each.split(' | ')[0])).toEqual(NAMES.slice(0, 6))
  })

  it('lists the lien release of a car in a loan', async () => {
    openPaperwork(
      repairCar,
      reply(listOf(item('purchase_bill_of_sale'), item('title_received'), item('lien_release'))),
    )

    await within(await findSection()).findByText('3 not ticked off')
    expect(rows().at(-1)).toBe('Lien released by the lender | Not ticked off')
  })

  it('shows all twelve names of a sold salvage car in a loan, then own items', async () => {
    openPaperwork(
      soldSalvageCar,
      reply(listOf(...ALL_TWELVE.map((key) => item(key)), own(5, 'Smog check'))),
    )

    await within(await findSection()).findByText('13 not ticked off')
    expect(rows().map((each) => each.split(' | ')[0])).toEqual([...NAMES, 'Smog check'])
  })

  it('says so in words when everything is ticked off or not needed', async () => {
    openPaperwork(
      repairCar,
      reply(
        listOf(
          item('purchase_bill_of_sale', { state: 'done', date: '2026-11-01' }),
          item('title_received', { state: 'not_needed' }),
          item('lien_release', { belongs: false, note: 'Loan removed' }),
        ),
      ),
    )

    await findSection()
    await waitFor(() => {
      expect(count()).toBe('Everything on this list is ticked off or marked as not needed.')
    })
    expect(screen.queryByRole('button', { name: /^Done/ })).toBeNull()
  })

  it('says 1 not ticked off', async () => {
    openPaperwork(repairCar, reply(listOf(item('purchase_bill_of_sale', { state: 'done', date: '2026-11-01' }), item('title_received'))))

    await within(await findSection()).findByText('1 not ticked off')
  })

  it('puts each state in words, with Done only beside an item not ticked off that belongs', async () => {
    openPaperwork(
      soldSalvageCar,
      reply(
        listOf(
          item('purchase_bill_of_sale'),
          item('title_received', { state: 'done', date: '2026-12-28' }),
          item('damage_photos', { state: 'not_needed', note: 'Seller sent them' }),
          item('lien_release', { belongs: false, note: 'Paid off at the sale' }),
          item('rebuilt_title', { belongs: false, state: 'done', date: '2026-12-02' }),
          item('rebuilt_inspection', { belongs: false, state: 'not_needed' }),
        ),
      ),
    )

    await within(await findSection()).findByText('1 not ticked off')
    expect(rows()).toEqual([
      'Bill of sale from the auction or seller | Not ticked off',
      'Title received | Done Dec 28, 2026',
      'Photos of the damage, before repairs | Not needed | Seller sent them',
      'Lien released by the lender | Not ticked off | Does not belong to this car now | Paid off at the sale',
      'Rebuilt title received | Done Dec 2, 2026 | Does not belong to this car now',
      'Rebuilt inspection passed | Not needed | Does not belong to this car now',
    ])
    const done = within(section())
      .getAllByRole('button', { name: /^Done/ })
      .map((button) => button.textContent)
    expect(done).toEqual(['Done, Bill of sale from the auction or seller'])
  })

  it('keeps a long name and note inside the row, the note in its own line', async () => {
    const name = 'N'.repeat(100)
    const note = 'word '.repeat(100).trim()
    openPaperwork(repairCar, reply(listOf(own(5, name, { note }))))

    await findSection()
    await waitFor(() => {
      expect(rows()).toEqual([`${name} | Not ticked off | ${note}`])
    })
    expect(row(name).querySelector('.paperwork-row__note')?.textContent).toBe(note)
  })
})

describe('ticking an item off with Done', () => {
  it('sends the note without a date, says so with Undo, and puts the focus on the row', async () => {
    const { replies, fetchMock } = openPaperwork(
      repairCar,
      reply(listOf(item('purchase_bill_of_sale'), item('title_received', { note: 'At the bank' }))),
    )
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)

    await findSection()
    const button = await waitFor(() => doneButton('Title received'))
    button.focus()
    fireEvent.click(button)

    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off “Title received”')
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/title_received')).toEqual({
      state: 'done',
      note: 'At the bank',
    })
    expect(document.activeElement).toBe(row('Title received'))

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => {
      expect(calls(fetchMock, 'PUT', '/api/cars/1/paperwork/title_received')).toHaveLength(2)
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/title_received')).toEqual({
      state: 'missing',
      note: 'At the bank',
    })
  })

  it('ticks off an own item with its name and note, and Undo puts it back', async () => {
    const { replies, fetchMock } = openPaperwork(
      repairCar,
      reply(listOf(own(5, 'Smog check', { note: 'Ask the shop' }))),
    )
    replies['PUT /api/paperwork/5'] = () => jsonResponse(200, cleanList)

    await findSection()
    fireEvent.click(await waitFor(() => doneButton('Smog check')))
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off “Smog check”')
    })
    expect(sentBody(fetchMock, 'PUT /api/paperwork/5')).toEqual({
      state: 'done',
      note: 'Ask the shop',
      name: 'Smog check',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => {
      expect(calls(fetchMock, 'PUT', '/api/paperwork/5')).toHaveLength(2)
    })
    expect(sentBody(fetchMock, 'PUT /api/paperwork/5')).toEqual({
      state: 'missing',
      note: 'Ask the shop',
      name: 'Smog check',
    })
  })

  it('shows the list that loads again, never the answer of the save', async () => {
    const { replies } = openPaperwork()
    // An old list in the answer: it must not come back on the screen.
    replies['PUT /api/cars/1/paperwork/title_received'] = () =>
      jsonResponse(200, listOf(item('title_received', { note: 'Old answer' })))

    await within(await findSection()).findByText(/not ticked off/)
    replies['GET /api/cars/1/paperwork'] = reply(
      listOf(item('purchase_bill_of_sale'), item('title_received', { state: 'done', date: '2026-12-30' })),
    )
    fireEvent.click(await waitFor(() => doneButton('Title received')))

    await waitFor(() => {
      expect(rows()).toEqual([
        'Bill of sale from the auction or seller | Not ticked off',
        'Title received | Done Dec 30, 2026',
      ])
    })
    expect(screen.queryByText('Old answer')).toBeNull()
  })

  it('keeps the old rows while the list loads again', async () => {
    const { replies } = openPaperwork()
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)

    await within(await findSection()).findByText(/not ticked off/)
    const again = held(() =>
      jsonResponse(200, listOf(item('purchase_bill_of_sale'), item('title_received', { state: 'done', date: '2026-12-30' }))),
    )
    replies['GET /api/cars/1/paperwork'] = again.reply
    fireEvent.click(await waitFor(() => doneButton('Title received')))
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off')
    })

    expect(rows()).toEqual([
      'Bill of sale from the auction or seller | Not ticked off',
      'Title received | Not ticked off',
    ])
    expect(within(section()).queryByText('Loading…')).toBeNull()
    again.release()
    await waitFor(() => {
      expect(rows()[1]).toBe('Title received | Done Dec 30, 2026')
    })
  })

  it('says so in a toast when it fails, and the item stays as it was', async () => {
    const { replies } = openPaperwork()
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(500, {})

    await findSection()
    const button = await waitFor(() => doneButton('Title received'))
    button.focus()
    fireEvent.click(button)

    await waitFor(() => {
      expect(lastToast()).toContain(
        'Could not tick off “Title received”. The server had a problem (HTTP 500).',
      )
    })
    expect(rows()[1]).toBe('Title received | Not ticked off')
    expect(doneButton('Title received').getAttribute('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(doneButton('Title received'))
  })
})

describe('one save per item at a time', () => {
  it('sends one request for two quick presses of Done', async () => {
    const { replies, fetchMock } = openPaperwork()
    const answer = held()
    replies['PUT /api/cars/1/paperwork/title_received'] = answer.reply

    await findSection()
    const button = await waitFor(() => doneButton('Title received'))
    fireEvent.click(button)
    fireEvent.click(button)

    await waitFor(() => {
      expect(button.getAttribute('aria-disabled')).toBe('true')
    })
    expect(button).toHaveProperty('disabled', false)
    fireEvent.click(button)
    answer.release()
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off')
    })
    expect(calls(fetchMock, 'PUT', '/api/cars/1/paperwork/title_received')).toHaveLength(1)
  })

  it('saves two different items at once', async () => {
    const { replies, fetchMock } = openPaperwork()
    const first = held()
    const second = held()
    replies['PUT /api/cars/1/paperwork/purchase_bill_of_sale'] = first.reply
    replies['PUT /api/cars/1/paperwork/title_received'] = second.reply

    await findSection()
    fireEvent.click(await waitFor(() => doneButton('Bill of sale from the auction or seller')))
    fireEvent.click(doneButton('Title received'))

    await waitFor(() => {
      expect(calls(fetchMock, 'PUT', '/api/cars/1/paperwork/purchase_bill_of_sale')).toHaveLength(1)
      expect(calls(fetchMock, 'PUT', '/api/cars/1/paperwork/title_received')).toHaveLength(1)
    })
    expect(doneButton('Title received').getAttribute('aria-disabled')).toBe('true')
    first.release()
    second.release()
    await waitFor(() => {
      expect(doneButton('Title received').getAttribute('aria-disabled')).toBe('false')
    })
  })

  it('never brings back an older list that answers after a newer one', async () => {
    const { replies } = openPaperwork()
    replies['PUT /api/cars/1/paperwork/purchase_bill_of_sale'] = () => jsonResponse(200, cleanList)
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)

    await within(await findSection()).findByText(/not ticked off/)
    // The load after the first save answers last, with the list from before the second one.
    const older = held(() =>
      jsonResponse(200, listOf(item('purchase_bill_of_sale', { state: 'done', date: '2026-12-30' }), item('title_received'))),
    )
    replies['GET /api/cars/1/paperwork'] = older.reply
    fireEvent.click(await waitFor(() => doneButton('Bill of sale from the auction or seller')))
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off “Bill of sale')
    })

    const newer = listOf(
      item('purchase_bill_of_sale', { state: 'done', date: '2026-12-30' }),
      item('title_received', { state: 'done', date: '2026-12-30' }),
    )
    replies['GET /api/cars/1/paperwork'] = reply(newer)
    fireEvent.click(doneButton('Title received'))
    await waitFor(() => {
      expect(count()).toBe('Everything on this list is ticked off or marked as not needed.')
    })

    older.release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(rows()).toEqual([
      'Bill of sale from the auction or seller | Done Dec 30, 2026',
      'Title received | Done Dec 30, 2026',
    ])
  })
})

/** The status chosen in a sheet, in words. */
const chosen = (sheet: HTMLElement) =>
  within(sheet)
    .getAllByRole('radio')
    .filter((radio) => (radio as HTMLInputElement).checked)
    .map((radio) => radio.closest('label')?.textContent)

/** Press the row, and say whether its sheet opened. */
function opens(name: string) {
  fireEvent.click(row(name))
  return screen.queryByRole('dialog') !== null
}

describe('an item that is saving opens no sheet until the list after the save is there', () => {
  const doneList = listOf(
    item('purchase_bill_of_sale'),
    item('title_received', { state: 'done', date: '2026-12-30', note: 'At the bank' }),
  )

  it('after Done, while the request is on its way and while the list loads again', async () => {
    const { replies, fetchMock } = openPaperwork(
      repairCar,
      reply(listOf(item('purchase_bill_of_sale'), item('title_received', { note: 'At the bank' }))),
    )
    await within(await findSection()).findByText('2 not ticked off')
    const put = held(() => jsonResponse(200, cleanList))
    const again = held(() => jsonResponse(200, doneList))
    replies['PUT /api/cars/1/paperwork/title_received'] = put.reply
    replies['GET /api/cars/1/paperwork'] = again.reply

    const button = doneButton('Title received')
    button.focus()
    fireEvent.click(button)
    expect(opens('Title received')).toBe(false)
    expect(row('Title received').getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-disabled')).toBe('true')

    put.release()
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off “Title received”')
    })
    await waitFor(() => {
      expect(calls(fetchMock, 'GET', '/api/cars/1/paperwork')).toHaveLength(2)
    })
    // The focus is on the row, and the list on screen is still the one from before.
    expect(document.activeElement).toBe(row('Title received'))
    expect(rows()[1]).toBe('Title received | Not ticked off | At the bank')
    expect(opens('Title received')).toBe(false)
    expect(doneButton('Title received').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(doneButton('Title received'))
    expect(calls(fetchMock, 'PUT', '/api/cars/1/paperwork/title_received')).toHaveLength(1)

    again.release()
    await waitFor(() => {
      expect(rows()[1]).toBe('Title received | Done Dec 30, 2026 | At the bank')
    })
    expect(row('Title received').getAttribute('aria-disabled')).toBe('false')
    expect(opens('Title received')).toBe(true)
    const sheet = screen.getByRole('dialog', { name: 'Title received' })
    expect(chosen(sheet)).toEqual(['Done'])
    expect(within(sheet).getByLabelText('Done on')).toHaveProperty('value', '2026-12-30')

    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, doneList)
    replies['GET /api/cars/1/paperwork'] = reply(doneList)
    fireEvent.change(within(sheet).getByLabelText('Note'), {
      target: { value: 'In the safe' },
    })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/title_received')).toEqual({
      state: 'done',
      date: '2026-12-30',
      note: 'In the safe',
    })
  })

  it('after the sheet’s Save, until the new list is there', async () => {
    const { replies } = openPaperwork(repairCar, reply(doneList))
    await within(await findSection()).findByText('1 not ticked off')
    expect(opens('Title received')).toBe(true)
    const sheet = screen.getByRole('dialog', { name: 'Title received' })
    const saved = listOf(
      item('purchase_bill_of_sale'),
      item('title_received', { state: 'done', date: '2026-12-30', note: 'In the safe' }),
    )
    const again = held(() => jsonResponse(200, saved))
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, saved)
    replies['GET /api/cars/1/paperwork'] = again.reply

    fireEvent.change(within(sheet).getByLabelText('Note'), { target: { value: 'In the safe' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(opens('Title received')).toBe(false)

    again.release()
    await waitFor(() => {
      expect(rows()[1]).toBe('Title received | Done Dec 30, 2026 | In the safe')
    })
    expect(opens('Title received')).toBe(true)
    expect(
      within(screen.getByRole('dialog', { name: 'Title received' })).getByLabelText('Note'),
    ).toHaveProperty('value', 'In the safe')
  })

  it('after Undo, also when Undo goes while the list after Done still loads', async () => {
    const before = listOf(item('purchase_bill_of_sale'), item('title_received', { note: 'At the bank' }))
    const { replies, fetchMock } = openPaperwork(repairCar, reply(before))
    await within(await findSection()).findByText('2 not ticked off')
    const afterDone = held(() => jsonResponse(200, doneList))
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)
    replies['GET /api/cars/1/paperwork'] = afterDone.reply

    fireEvent.click(doneButton('Title received'))
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off “Title received”')
    })
    // The list after Done is on its way.
    await waitFor(() => {
      expect(calls(fetchMock, 'GET', '/api/cars/1/paperwork')).toHaveLength(2)
    })
    const afterUndo = held(() => jsonResponse(200, before))
    replies['GET /api/cars/1/paperwork'] = afterUndo.reply
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => {
      expect(calls(fetchMock, 'PUT', '/api/cars/1/paperwork/title_received')).toHaveLength(2)
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/title_received')).toEqual({
      state: 'missing',
      note: 'At the bank',
    })
    expect(opens('Title received')).toBe(false)

    // The list after Done was replaced by the one after Undo, so it frees nothing.
    afterDone.release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(opens('Title received')).toBe(false)

    afterUndo.release()
    await waitFor(() => {
      expect(row('Title received').getAttribute('aria-disabled')).toBe('false')
    })
    expect(rows()[1]).toBe('Title received | Not ticked off | At the bank')
    expect(opens('Title received')).toBe(true)
    expect(chosen(screen.getByRole('dialog', { name: 'Title received' }))).toEqual([
      'Not ticked off',
    ])
  })

  it('while another item opens at once', async () => {
    const { replies } = openPaperwork()
    await within(await findSection()).findByText('2 not ticked off')
    const put = held()
    replies['PUT /api/cars/1/paperwork/title_received'] = put.reply

    fireEvent.click(doneButton('Title received'))
    expect(opens('Title received')).toBe(false)
    expect(
      doneButton('Bill of sale from the auction or seller').getAttribute('aria-disabled'),
    ).toBe('false')
    expect(opens('Bill of sale from the auction or seller')).toBe(true)
    expect(
      screen.getByRole('dialog', { name: 'Bill of sale from the auction or seller' }),
    ).toBeDefined()
    put.release()
  })

  it('shows Try again when the list after the save does not load, and is free again', async () => {
    const { replies } = openPaperwork()
    await within(await findSection()).findByText('2 not ticked off')
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)
    replies['GET /api/cars/1/paperwork'] = () => jsonResponse(500, {})

    fireEvent.click(doneButton('Title received'))
    expect(await within(section()).findByText('Could not load the paperwork')).toBeDefined()

    replies['GET /api/cars/1/paperwork'] = reply(doneList)
    fireEvent.click(within(section()).getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(rows()[1]).toBe('Title received | Done Dec 30, 2026 | At the bank')
    })
    expect(opens('Title received')).toBe(true)
  })
})

describe('the sheet of an item', () => {
  async function openSheet(entries: PaperworkEntry[], name: string) {
    const opened = openPaperwork(soldSalvageCar, reply(listOf(...entries)))
    await findSection()
    await waitFor(() => row(name))
    fireEvent.click(row(name))
    return { ...opened, sheet: screen.getByRole('dialog', { name }) }
  }


  it('for an item not ticked off: its status and note, without a date', async () => {
    const { sheet } = await openSheet([item('title_received', { note: 'At the bank' })], 'Title received')

    expect(chosen(sheet)).toEqual(['Not ticked off'])
    expect(within(sheet).queryByLabelText('Done on')).toBeNull()
    expect(within(sheet).getByLabelText('Note')).toHaveProperty('value', 'At the bank')
    expect(within(sheet).queryByLabelText('Name')).toBeNull()
    expect(within(sheet).queryByRole('button', { name: 'Delete item' })).toBeNull()
  })

  it('for a done item: the date, and Save sends it with the note', async () => {
    const { sheet, replies, fetchMock } = await openSheet(
      [item('title_received', { state: 'done', date: '2026-12-28', note: 'In the safe' })],
      'Title received',
    )
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)

    expect(chosen(sheet)).toEqual(['Done'])
    fireEvent.change(within(sheet).getByLabelText('Done on'), { target: { value: '2026-12-27' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/title_received')).toEqual({
      state: 'done',
      date: '2026-12-27',
      note: 'In the safe',
    })
    expect(lastToast()).toContain('Saved “Title received”')
    expect(document.activeElement).toBe(row('Title received'))
  })

  it('for an item not needed: Save sends no date', async () => {
    const { sheet, replies, fetchMock } = await openSheet(
      [item('damage_photos', { state: 'not_needed' })],
      'Photos of the damage, before repairs',
    )
    replies['PUT /api/cars/1/paperwork/damage_photos'] = () => jsonResponse(200, cleanList)

    expect(chosen(sheet)).toEqual(['Not needed'])
    fireEvent.change(within(sheet).getByLabelText('Note'), { target: { value: 'Seller sent them' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/damage_photos')).toEqual({
      state: 'not_needed',
      date: null,
      note: 'Seller sent them',
    })
  })

  it('asks for a date from today once Done is chosen', async () => {
    const { sheet, replies, fetchMock } = await openSheet([item('title_received')], 'Title received')
    replies['PUT /api/cars/1/paperwork/title_received'] = () => jsonResponse(200, cleanList)

    fireEvent.click(within(sheet).getByLabelText('Done'))
    const date = within(sheet).getByLabelText('Done on')
    expect(date).toHaveProperty('value', today())
    expect(date.getAttribute('max')).toBe(today())
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/cars/1/paperwork/title_received')).toEqual({
      state: 'done',
      date: today(),
      note: '',
    })
  })

  it('says when the item does not belong to the car now', async () => {
    const { sheet } = await openSheet(
      [item('lien_release', { belongs: false })],
      'Lien released by the lender',
    )

    expect(within(sheet).getByText('Does not belong to this car now.')).toBeDefined()
  })

  it('stays open with everything typed when saving fails, with the error at its field', async () => {
    const { sheet, replies } = await openSheet([item('title_received')], 'Title received')
    replies['PUT /api/cars/1/paperwork/title_received'] = () =>
      jsonResponse(422, {
        detail: [{ loc: ['body', 'note'], msg: 'Value error, At most 500 characters' }],
      })

    const note = within(sheet).getByLabelText('Note')
    fireEvent.change(note, { target: { value: 'x'.repeat(501) } })
    fireEvent.click(within(sheet).getByLabelText('Not needed'))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(within(sheet).getByText('At most 500 characters')).toBeDefined()
    })
    expect(screen.getByRole('dialog', { name: 'Title received' })).toBe(sheet)
    expect(note).toHaveProperty('value', 'x'.repeat(501))
    expect(note.getAttribute('aria-invalid')).toBe('true')
    expect(chosen(sheet)).toEqual(['Not needed'])
    expect(document.activeElement).toBe(note)
  })

  it('gives the focus back to the row when it closes', async () => {
    const { sheet } = await openSheet([item('title_received')], 'Title received')

    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(document.activeElement).toBe(row('Title received'))
  })
})

describe('own items', () => {
  it('are added from Add an item, which gets the focus back', async () => {
    const { replies, fetchMock } = openPaperwork()
    replies['POST /api/cars/1/paperwork'] = () => jsonResponse(201, cleanList)

    await findSection()
    const add = await within(section()).findByRole('button', { name: 'Add an item' })
    fireEvent.click(add)
    const sheet = screen.getByRole('dialog', { name: 'Add an item' })
    expect(within(sheet).queryByRole('link')).toBeNull()
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Smog check' } })
    fireEvent.change(within(sheet).getByLabelText('Note'), { target: { value: 'Ask the shop' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/paperwork')).toEqual({
      state: 'missing',
      date: null,
      note: 'Ask the shop',
      name: 'Smog check',
    })
    expect(lastToast()).toContain('Added “Smog check”')
    expect(document.activeElement).toBe(add)
  })

  it('need a name', async () => {
    const { fetchMock } = openPaperwork()

    await findSection()
    fireEvent.click(await within(section()).findByRole('button', { name: 'Add an item' }))
    const sheet = screen.getByRole('dialog', { name: 'Add an item' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(within(sheet).getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
    })
    expect(calls(fetchMock, 'POST', '/api/cars/1/paperwork')).toHaveLength(0)
  })

  it('are changed with their name', async () => {
    const { replies, fetchMock } = openPaperwork(
      repairCar,
      reply(listOf(own(5, 'Smog check', { state: 'done', date: '2026-12-20' }))),
    )
    replies['PUT /api/paperwork/5'] = () => jsonResponse(200, cleanList)

    await findSection()
    fireEvent.click(await waitFor(() => row('Smog check')))
    const sheet = screen.getByRole('dialog', { name: 'Smog check' })
    expect(within(sheet).queryByRole('link')).toBeNull()
    expect(within(sheet).queryByText(/Checked on/)).toBeNull()
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Emissions test' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(sentBody(fetchMock, 'PUT /api/paperwork/5')).toEqual({
      state: 'done',
      date: '2026-12-20',
      note: '',
      name: 'Emissions test',
    })
    expect(lastToast()).toContain('Saved “Emissions test”')
  })

  it('are deleted without a question, with Undo, and the focus goes to Add an item', async () => {
    const smog = own(5, 'Smog check', { state: 'done', date: '2026-12-20', note: 'Passed' })
    const { replies, fetchMock } = openPaperwork(repairCar, reply(listOf(item('title_received'), smog)))
    replies['DELETE /api/paperwork/5'] = () => new Response(null, { status: 204 })
    replies['POST /api/cars/1/paperwork'] = () => jsonResponse(201, cleanList)

    await within(await findSection()).findByText(/not ticked off/)
    fireEvent.click(await waitFor(() => row('Smog check')))
    const sheet = screen.getByRole('dialog', { name: 'Smog check' })
    replies['GET /api/cars/1/paperwork'] = reply(listOf(item('title_received')))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete item' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(calls(fetchMock, 'DELETE', '/api/paperwork/5')).toHaveLength(1)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add an item' }))
    expect(lastToast()).toContain('Deleted “Smog check”')

    replies['GET /api/cars/1/paperwork'] = reply(listOf(item('title_received'), { ...smog, id: 6 }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => {
      expect(calls(fetchMock, 'POST', '/api/cars/1/paperwork')).toHaveLength(1)
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/paperwork')).toEqual({
      state: 'done',
      date: '2026-12-20',
      note: 'Passed',
      name: 'Smog check',
    })
    await waitFor(() => {
      expect(rows().at(-1)).toBe('Smog check | Done Dec 20, 2026 | Passed')
    })
  })

  it('stay with their sheet open when deleting fails', async () => {
    const { replies } = openPaperwork(repairCar, reply(listOf(own(5, 'Smog check'))))
    replies['DELETE /api/paperwork/5'] = () => jsonResponse(500, {})

    await findSection()
    fireEvent.click(await waitFor(() => row('Smog check')))
    const sheet = screen.getByRole('dialog', { name: 'Smog check' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete item' }))

    expect(await within(sheet).findByText('Not deleted')).toBeDefined()
    expect(screen.getByRole('dialog', { name: 'Smog check' })).toBe(sheet)
  })
})

describe('why an item is on the list', () => {
  const TL_11 = ['FLHSMV procedure TL-11', 'https://www.flhsmv.gov/pdf/proc/tl/tl-11.pdf']
  const TL_37 = ['FLHSMV procedure TL-37', 'https://www.flhsmv.gov/pdf/proc/tl/tl-37.pdf']
  const SELLING = [
    'FLHSMV, Selling a Vehicle',
    'https://www.flhsmv.gov/safety-center/consumer-education/selling-vehicle-florida/',
  ]
  const OWN_STEP = 'Your own step, not a rule of the state.'
  const SALVAGE =
    'The rebuilt inspection asks for photos of the whole wrecked car from at least two angles, and original receipts for major parts. The rebuilt title follows it.'

  const cases: [ChecklistItem, string, string[][]][] = [
    ['purchase_bill_of_sale', OWN_STEP, []],
    ['title_received', OWN_STEP, []],
    ['damage_photos', SALVAGE, [TL_37]],
    ['parts_receipts', SALVAGE, [TL_37]],
    ['rebuilt_inspection', SALVAGE, [TL_37]],
    ['rebuilt_title', SALVAGE, [TL_37]],
    ['lien_release', 'FLHSMV says a lien must be satisfied before a private sale.', [SELLING]],
    [
      'title_ready',
      'Your own step, not a rule of the state. With an electronic title, seller and buyer go to a service center together, or a paper title is requested first.',
      [TL_11],
    ],
    [
      'sale_bill_of_sale',
      'Form HSMV 82050 can be the bill of sale, signed by both.',
      [['Form HSMV 82050', 'https://www.flhsmv.gov/pdf/forms/82050.pdf']],
    ],
    [
      'title_signed_over',
      'The seller fills in the price, signs, and hands over the title at the sale. The rule about the price does not apply to a transfer by a licensed dealer. For most cars both also sign the odometer reading.',
      [TL_11],
    ],
    ['plate_removed', 'The plate stays with the seller.', [SELLING]],
    [
      'notice_of_sale',
      'The seller files it within 30 days of the sale. This does not apply to a sale to or by a licensed dealer.',
      [
        ['Section 319.22(2)(b)', 'https://www.flsenate.gov/Laws/Statutes/2026/319.22'],
        ['form HSMV 82050', 'https://www.flhsmv.gov/pdf/forms/82050.pdf'],
      ],
    ],
  ]

  it.each(cases)('%s says exactly why, with its links', async (key, text, links) => {
    const name = NAMES[ALL_TWELVE.indexOf(key)] ?? ''
    openPaperwork(soldSalvageCar, reply(listOf(item(key))))

    await findSection()
    fireEvent.click(await waitFor(() => row(name)))
    const sheet = screen.getByRole('dialog', { name })
    const why = sheet.querySelector('.paperwork-why')
    expect([...(why?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([
      text,
      ...(links.length > 0 ? [links.map(([label]) => label).join(', ')] : []),
      'Checked on December 30, 2026. This is information, not legal advice.',
    ])
    const anchors = within(sheet).queryAllByRole('link')
    expect(anchors.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(links)
    for (const anchor of anchors) {
      expect(anchor.getAttribute('target')).toBe('_blank')
      expect(anchor.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })
})

/** Every piece of text in the element, each on its own line, so words never run together. */
function textsOf(element: Element): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const texts: string[] = []
  while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? '')
  return texts.join('\n')
}

describe('the words of the paperwork part', () => {
  it('never give a verdict, in any state or sheet', async () => {
    const states: Partial<PaperworkEntry>[] = [
      {},
      { state: 'done', date: '2026-12-28' },
      { state: 'not_needed' },
      { belongs: false },
    ]
    const entries = ALL_TWELVE.map((key, i) => item(key, states[i % states.length]))
    const { replies } = openPaperwork(
      soldSalvageCar,
      reply(listOf(...entries, own(5, 'Smog check'))),
    )
    replies['PUT /api/cars/1/paperwork/purchase_bill_of_sale'] = () => jsonResponse(200, cleanList)

    await findSection()
    await waitFor(() => row('Smog check'))
    const texts = [textsOf(section())]
    for (const name of [...NAMES, 'Smog check']) {
      fireEvent.click(row(name))
      const sheet = screen.getByRole('dialog', { name })
      for (const choice of ['Not ticked off', 'Done', 'Not needed']) {
        fireEvent.click(within(sheet).getByLabelText(choice))
        texts.push(textsOf(sheet))
      }
      fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add an item' }))
    texts.push(textsOf(screen.getByRole('dialog', { name: 'Add an item' })))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    fireEvent.click(doneButton(NAMES[0] ?? ''))
    await waitFor(() => {
      expect(lastToast()).toContain('Ticked off')
    })
    texts.push(lastToast())

    const all = texts.join('\n')
    expect(all).toContain('License plate removed')
    for (const verdict of ['can be sold', 'cannot be sold', 'illegal', 'late', 'overdue', 'complete']) {
      expect(all).not.toMatch(new RegExp(`\\b${verdict}\\b`, 'i'))
    }
  })
})

describe('when the paperwork does not load', () => {
  it('says so with Try again, and the rest of the page works', async () => {
    const { replies } = openPaperwork(repairCar, () => jsonResponse(500, {}))

    await findSection()
    expect(await within(section()).findByText('Could not load the paperwork')).toBeDefined()
    expect(screen.getByRole('region', { name: 'Expenses' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'List it' })).toBeDefined()

    replies['GET /api/cars/1/paperwork'] = reply(cleanList)
    fireEvent.click(within(section()).getByRole('button', { name: 'Try again' }))
    expect(await within(section()).findByText('2 not ticked off')).toBeDefined()
    expect(within(section()).queryByText('Could not load the paperwork')).toBeNull()
  })

  it('loads again after a stage move', async () => {
    const { replies, fetchMock } = openPaperwork()
    replies['POST /api/cars/1/stage'] = () => jsonResponse(200, { ...repairCar, stage: 'listed' })

    await within(await findSection()).findByText('2 not ticked off')
    const before = calls(fetchMock, 'GET', '/api/cars/1/paperwork').length
    fireEvent.click(screen.getByRole('button', { name: 'List it' }))
    const sheet = screen.getByRole('dialog', { name: 'List it' })
    const submit = sheet.querySelector('button[type="submit"]')
    if (!submit) throw new Error('No submit button')
    fireEvent.click(submit)

    await waitFor(() => {
      expect(calls(fetchMock, 'GET', '/api/cars/1/paperwork').length).toBeGreaterThan(before)
    })
  })
})

describe('the warning before deleting a car', () => {
  it.each([
    [2, 0, 2, 'This also deletes 2 expenses and its stage history (2 changes). This cannot be undone.'],
    [0, 0, 1, 'This also deletes its stage history (1 change). This cannot be undone.'],
    [2, 1, 2, 'This also deletes 2 expenses, 1 paperwork item and its stage history (2 changes). This cannot be undone.'],
    [2, 3, 2, 'This also deletes 2 expenses, 3 paperwork items and its stage history (2 changes). This cannot be undone.'],
    [0, 3, 3, 'This also deletes 3 paperwork items and its stage history (3 changes). This cannot be undone.'],
  ])(
    'with %i expenses and %i paperwork items says what goes',
    async (expenses, paperworkItems, changes, sentence) => {
      const { replies } = openPaperwork()
      replies['GET /api/cars/1/deletion'] = () =>
        jsonResponse(200, {
          expenses,
          paperwork_items: paperworkItems,
          stage_changes: changes,
          refusal: null,
        })

      fireEvent.click(await screen.findByRole('button', { name: 'Delete car' }))
      const dialog = await screen.findByRole('dialog', { name: 'Delete this car?' })
      expect(dialog.querySelector('p')?.textContent).toBe(sentence)
    },
  )
})

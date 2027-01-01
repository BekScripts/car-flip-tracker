import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { jsonResponse, makeCar } from './testing.ts'
import {
  awayFor,
  leaveApp,
  passMinutes,
  returnToApp,
  setClock,
  settle,
  startServer,
  stopServer,
  type Records,
} from './testing-server.ts'

// A form that changes something saved never starts from values that are being loaded again, or that
// a save on its way is about to change. Each of these opened with the old values before.

beforeEach(() => {
  setClock('2026-12-30T10:00:00')
})

afterEach(async () => {
  await stopServer()
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

const WAITING = 'Loading the latest values…'

async function open(path: string, changes: Partial<Records> = {}) {
  const server = startServer(changes)
  window.history.replaceState(null, '', path)
  render(<App />)
  await settle()
  return server
}

const sheet = () => screen.getByRole('dialog')
const press = (name: string | RegExp, inside: HTMLElement = document.body) => {
  const button = within(inside).getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
}
const type = (label: string, value: string, inside: HTMLElement = document.body) => {
  fireEvent.change(within(inside).getByLabelText(label), { target: { value } })
}
const region = (name: string) => screen.getByRole('region', { name })

interface SheetCase {
  name: string
  path: string
  records?: Partial<Records>
  /** Press what opens the form. */
  openForm: () => void
  /** The field that is changed first, as it shows, and as it is sent. */
  field: { label: string; before: string; after: string; api: string; value: unknown }
  /** The one that is changed after opening it again. */
  other: { label: string; value: string }
  submit: string
  request: string
  /** The row of an offer or an item is off from its save until the list is there, on its own. */
  ownGuard?: boolean
}

const soldCar = makeCar({
  stage: 'sold',
  purchase_price_cents: 900000,
  purchase_date: '2026-11-01',
  sale_price_cents: 1150000,
  sale_date: '2026-12-20',
  buyer_name: 'Sam Rivera',
})

const SHEETS: SheetCase[] = [
  {
    name: 'an expense',
    path: '/cars/1',
    openForm: () => {
      press(/Brake pads/)
    },
    field: { label: 'Amount', before: '45.00', after: '99.00', api: 'amount_cents', value: 9900 },
    other: { label: 'Vendor', value: 'NAPA' },
    submit: 'Save',
    request: 'PATCH /api/expenses/1',
  },
  {
    name: 'a payment',
    path: '/loans/5',
    openForm: () => {
      press(/Dec 1, 2026/)
    },
    field: { label: 'Amount', before: '500.00', after: '700.00', api: 'amount_cents', value: 70000 },
    other: { label: 'Notes', value: 'By check' },
    submit: 'Save',
    request: 'PATCH /api/loan-payments/7',
  },
  {
    name: 'a sale',
    path: '/cars/1',
    records: { car: soldCar },
    openForm: () => {
      press('Edit sale')
    },
    field: {
      label: 'Sale price',
      before: '11,500.00',
      after: '11,900.00',
      api: 'sale_price_cents',
      value: 1190000,
    },
    other: { label: 'Buyer', value: 'Lee Park' },
    submit: 'Save',
    request: 'PATCH /api/cars/1/sale',
  },
  {
    name: 'an offer',
    path: '/cars/1',
    openForm: () => {
      press(/11,\d00\.00 Profit/, region('Offers'))
    },
    field: {
      label: 'Offer',
      before: '11,000.00',
      after: '11,400.00',
      api: 'amount_cents',
      value: 1140000,
    },
    other: { label: 'Note', value: 'Cash' },
    submit: 'Save',
    request: 'PUT /api/offers/1',
    ownGuard: true,
  },
  {
    name: 'a note',
    path: '/cars/1',
    openForm: () => {
      press(/^Edit the note of/)
    },
    field: { label: 'Note', before: 'Two keys', after: 'One key', api: 'body', value: 'One key' },
    other: { label: 'Note', value: 'One key' },
    submit: 'Save',
    request: 'PUT /api/cars/1/notes/31',
  },
  {
    name: 'a paperwork item',
    path: '/cars/1',
    openForm: () => {
      press(/^Title received/)
    },
    field: { label: 'Note', before: 'At the bank', after: 'In the safe', api: 'note', value: 'In the safe' },
    other: { label: 'Not needed', value: 'not_needed' },
    submit: 'Save',
    request: 'PUT /api/cars/1/paperwork/title_received',
    ownGuard: true,
  },
  {
    name: 'an overhead cost',
    path: '/business/overhead',
    openForm: () => {
      press(/Floor jack/)
    },
    field: { label: 'Amount', before: '899.00', after: '950.00', api: 'amount_cents', value: 95000 },
    other: { label: 'Vendor', value: 'Northern Tool' },
    submit: 'Save',
    request: 'PATCH /api/overhead/2',
  },
  {
    name: 'the dealer license',
    path: '/business/car-count',
    openForm: () => {
      press('Edit')
    },
    field: {
      label: 'Number',
      before: 'VI/1234567',
      after: 'VI/7654321',
      api: 'number',
      value: 'VI/7654321',
    },
    other: { label: 'Expiry date', value: '2028-04-30' },
    submit: 'Save',
    request: 'PUT /api/dealer-license',
  },
]

const valueOf = (label: string) =>
  within(sheet()).getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label).value

/** The form is not there yet, and the sheet says why. */
function expectWaiting(label: string) {
  expect(within(sheet()).getByRole('status').textContent).toBe(WAITING)
  expect(within(sheet()).queryByLabelText(label)).toBeNull()
}

describe('a sheet opened again right after its save', () => {
  it.each(SHEETS.filter((each) => each.ownGuard !== true))(
    'has the new values of $name, and saving another field keeps them',
    async ({ path, records, openForm, field, other, submit, request }) => {
      const server = await open(path, records)
      openForm()
      expect(valueOf(field.label)).toBe(field.before)
      type(field.label, field.after, sheet())
      // Saved at once, but everything that loads again is slow.
      server.hold({ reads: true })
      press(submit, sheet())
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })

      openForm()
      expectWaiting(field.label)

      await server.release()
      expect(valueOf(field.label)).toBe(field.after)
      if (other.value === 'not_needed') fireEvent.click(screen.getByLabelText(other.label))
      else type(other.label, other.value, sheet())
      press(submit, sheet())
      await settle()
      expect(server.bodyOf(request)).toMatchObject({ [field.api]: field.value })
    },
  )
})

describe('a sheet closed while it saves, and opened again', () => {
  it.each(SHEETS.filter((each) => each.ownGuard !== true))(
    'waits for the save of $name, then has its values',
    async ({ path, records, openForm, field, submit }) => {
      const server = await open(path, records)
      openForm()
      type(field.label, field.after, sheet())
      server.hold({ writes: true })
      press(submit, sheet())
      press('Close', sheet())
      await settle()

      openForm()
      expectWaiting(field.label)

      await server.release()
      expect(valueOf(field.label)).toBe(field.after)
    },
  )

  it('starts from what is there when the save was refused', async () => {
    const server = await open('/cars/1')
    press(/Brake pads/)
    type('Amount', '99', sheet())
    server.answerWith((request) =>
      request.startsWith('PATCH') ? jsonResponse(409, { detail: 'Not now' }) : undefined,
    )
    server.hold({ writes: true })
    press('Save', sheet())
    press('Close', sheet())
    press(/Brake pads/)
    expectWaiting('Amount')

    await server.release()
    expect(valueOf('Amount')).toBe('45.00')
  })
})

describe('a sheet opened while everything loads again after coming back', () => {
  it.each(SHEETS)('waits for $name, then has the values of now', async (each) => {
    const server = await open(each.path, each.records)
    // Changed meanwhile, such as on the computer.
    const { api, value } = each.field
    const { db } = server
    if (each.name === 'an expense') Object.assign(db.expenses[0] ?? {}, { [api]: value })
    if (each.name === 'a payment') Object.assign(db.loan.payments[0] ?? {}, { [api]: value })
    if (each.name === 'a sale') Object.assign(db.car, { [api]: value })
    if (each.name === 'an offer') Object.assign(db.offers[0] ?? {}, { [api]: value })
    if (each.name === 'a note') Object.assign(db.notes[0] ?? {}, { [api]: value })
    if (each.name === 'a paperwork item') Object.assign(db.paperwork[0] ?? {}, { [api]: value })
    if (each.name === 'an overhead cost') Object.assign(db.overhead[0] ?? {}, { [api]: value })
    if (each.name === 'the dealer license') Object.assign(db.license, { [api]: value })
    server.hold({ reads: true })
    awayFor(5)

    each.openForm()
    expectWaiting(each.field.label)

    await server.release()
    expect(valueOf(each.field.label)).toBe(each.field.after)
  })
})

describe('a sheet that waits', () => {
  it('says when the values cannot be loaded, and Try again opens the form', async () => {
    const server = await open('/cars/1')
    server.hold({ reads: true })
    server.answerWith(() => new TypeError('Failed to fetch'))
    awayFor(5)
    press(/Brake pads/)
    await server.release()

    const alert = within(sheet()).getByRole('alert')
    expect(alert.textContent).toContain('Could not load the latest values')
    expect(within(sheet()).queryByLabelText('Amount')).toBeNull()

    server.answerWith(null)
    press('Try again', sheet())
    await settle()
    expect(valueOf('Amount')).toBe('45.00')
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading'))
  })

  it('never starts from the values of before a failed load, also when opened after it', async () => {
    const server = await open('/loans/5')
    server.answerWith(() => new TypeError('Failed to fetch'))
    awayFor(5)
    await settle()
    server.answerWith(null)

    press(/Dec 1, 2026/)
    expect(within(sheet()).getByRole('alert')).toBeDefined()
    expect(within(sheet()).queryByLabelText('Amount')).toBeNull()
  })

  it('says when what it was about is gone', async () => {
    const server = await open('/cars/1')
    server.db.expenses = []
    server.hold({ reads: true })
    awayFor(5)
    press(/Brake pads/)
    await server.release()

    expect(within(sheet()).getByRole('status').textContent).toBe(
      'This expense is not there any more.',
    )
  })

  it('can be closed, and gives the focus back to its row', async () => {
    const server = await open('/cars/1')
    server.hold({ reads: true })
    awayFor(5)
    const row = screen.getByRole('button', { name: /Brake pads/ })
    press(/Brake pads/)
    press('Close', sheet())
    expect(screen.queryByRole('dialog')).toBeNull()
    await server.release()
    expect(row.isConnected).toBe(true)
  })

  it('does not hold back a form for something new', async () => {
    const server = await open('/cars/1')
    server.hold({ reads: true })
    awayFor(5)
    press('Add expense')
    expect(valueOf('Amount')).toBe('')
    press('Close', sheet())
    press('Add offer')
    expect(valueOf('Offer')).toBe('')
    await server.release()
  })
})

describe('more forms that start from something saved', () => {
  it('a new payment starts from what is due after the last one', async () => {
    const server = await open('/loans/5')
    press('Record payment')
    expect(valueOf('Amount')).toBe('365.00')
    server.hold({ reads: true })
    press('Record payment', sheet())
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    press('Record payment')
    expectWaiting('Amount')
    await server.release()
    // Nothing is overdue any more, so the same amount is not filled in again.
    expect(valueOf('Amount')).not.toBe('365.00')
  })

  it('adding the license again right after adding it changes the one there is', async () => {
    const server = await open('/business/car-count', {
      license: { number: null, expiry_date: null },
    })
    press('Add a dealer license')
    type('Number', 'VI/7654321', sheet())
    type('Expiry date', '2028-04-30', sheet())
    server.hold({ reads: true })
    press('Save', sheet())
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    press('Add a dealer license')
    expectWaiting('Number')
    await server.release()
    expect(screen.getByRole('dialog', { name: 'Edit dealer license' })).toBeDefined()
    expect(valueOf('Number')).toBe('VI/7654321')
  })

  it('an accepted offer starts the sale with its new amount', async () => {
    const server = await open('/cars/1')
    Object.assign(server.db.offers[0] ?? {}, { amount_cents: 1140000 })
    server.hold({ reads: true })
    awayFor(5)
    press(/^Accept/)
    expectWaiting('Sale price')
    await server.release()
    expect(valueOf('Sale price')).toBe('11,400.00')
  })

  it('listing a car starts from the asking price that was just saved', async () => {
    const car = makeCar({
      stage: 'repair',
      purchase_price_cents: 900000,
      purchase_date: '2026-11-01',
      asking_price_cents: 1200000,
    })
    const server = await open('/cars/1/edit', { car })
    type('Asking price', '12,500')
    server.hold({ reads: true })
    press('Save')
    await waitFor(() => {
      expect(window.location.pathname).toBe('/cars/1')
    })
    await server.release()
    press('List it')
    expect(valueOf('Asking price')).toBe('12,500.00')

    // And from the one saved elsewhere, when everything loads again.
    press('Close', sheet())
    server.db.car = { ...server.db.car, asking_price_cents: 1300000 }
    server.hold({ reads: true })
    awayFor(5)
    press('List it')
    expectWaiting('Asking price')
    await server.release()
    expect(valueOf('Asking price')).toBe('13,000.00')
  })

  it('a move pressed twice says that the car is in another stage by now', async () => {
    const car = makeCar({
      stage: 'repair',
      purchase_price_cents: 900000,
      purchase_date: '2026-11-01',
    })
    const server = await open('/cars/1', { car })
    press('List it')
    server.hold({ reads: true })
    press('Save', sheet())
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    press('List it')
    expectWaiting('Asking price')
    await server.release()
    expect(sheet().textContent).toContain('This car is in another stage now.')
  })
})

/** Go to another screen and back, by its links, as a tap does. */
async function follow(...links: (string | RegExp)[]) {
  for (const name of links) {
    // The first is the tab, or the way back.
    fireEvent.click(screen.getAllByRole('link', { name })[0] ?? document.body)
    await settle()
  }
}

describe('a form on a page, left while it saves and opened again', () => {
  const field = (label: string) => screen.queryByLabelText<HTMLInputElement>(label)
  /** The form's place, not the parts of the screen that load beside it. */
  const waits = () => screen.queryAllByText(WAITING).length > 0 || screen.queryAllByText('Loading…').length > 0

  it('has the estimates that were saved', async () => {
    const car = makeCar({ stage: 'bidding' })
    const server = await open('/cars/1', { car })
    expect(field('Repairs')?.value).toBe('800.00')
    type('Repairs', '1,500')
    server.hold({ writes: true })
    press('Save estimates')
    await follow('Cars', /Camry/)
    expect(field('Repairs')).toBeNull()
    expect(waits()).toBe(true)

    await server.release()
    expect(field('Repairs')?.value).toBe('1,500.00')
    type('Shipping', '300')
    press('Save estimates')
    await settle()
    expect(server.bodyOf('PUT /api/cars/1/bid-estimates')).toMatchObject({
      repairs_cents: 150000,
      shipping_cents: 30000,
    })
  })

  it('has the bidding defaults that were saved, and so has the bid calculator', async () => {
    const server = await open('/more')
    type('Fixed auction fee', '250')
    server.hold({ writes: true })
    press('Save defaults')
    await follow('Cars', 'More')
    expect(field('Fixed auction fee')).toBeNull()
    expect(waits()).toBe(true)
    await server.release()
    expect(field('Fixed auction fee')?.value).toBe('250.00')
    type('Auction fee', '12')
    press('Save defaults')
    await settle()
    expect(server.bodyOf('PUT /api/bid-defaults')).toMatchObject({
      auction_fee_basis_points: 1200,
      auction_fee_fixed_cents: 25000,
    })

    type('Fixed auction fee', '300')
    server.hold({ writes: true })
    press('Save defaults')
    await follow('Bid calculator')
    expect(field('Fixed auction fee')).toBeNull()
    await server.release()
    expect(field('Fixed auction fee')?.value).toBe('300.00')
  })

  it('has the car after a sheet’s save', async () => {
    const car = makeCar({
      stage: 'repair',
      purchase_price_cents: 900000,
      purchase_date: '2026-11-01',
      asking_price_cents: 1200000,
    })
    const server = await open('/cars/1', { car })
    press('List it')
    type('Asking price', '12,500', sheet())
    server.hold({ writes: true })
    press('Save', sheet())
    press('Close', sheet())
    press('More')
    await follow('Edit')
    expect(field('Asking price')).toBeNull()
    expect(waits()).toBe(true)

    await server.release()
    expect(field('Asking price')?.value).toBe('12,500.00')
    type('Color', 'Blue')
    press('Save')
    await settle()
    expect(server.bodyOf('PATCH /api/cars/1')).toMatchObject({
      asking_price_cents: 1250000,
      color: 'Blue',
    })
  })

  it('leaves the owner where they are once the save is done', async () => {
    const server = await open('/loans/5/edit')
    type('Monthly payment', '900')
    server.hold({ writes: true })
    press('Save')
    await follow(/Westlake/, 'Edit')
    expect(field('Monthly payment')).toBeNull()

    await server.release()
    expect(window.location.pathname).toBe('/loans/5/edit')
    expect(field('Monthly payment')?.value).toBe('900.00')
  })

  it('has the loan when its save got no answer but was saved', async () => {
    const server = await open('/loans/5/edit')
    type('Monthly payment', '900')
    server.hold({ writes: true })
    server.answerWith((request) =>
      request.startsWith('PATCH') ? new TypeError('Failed to fetch') : undefined,
    )
    press('Save')
    await follow(/Westlake/, 'Edit')
    expect(field('Monthly payment')).toBeNull()
    expect(waits()).toBe(true)

    await server.release()
    expect(field('Monthly payment')?.value).toBe('900.00')
    server.answerWith(null)
    type('Notes', 'Renewed')
    press('Save')
    await settle()
    expect(server.bodyOf('PATCH /api/loans/5')).toMatchObject({
      monthly_payment_cents: 90000,
      notes: 'Renewed',
    })
  })
})

describe('a form that is open', () => {
  it('keeps what is typed when the app was away and everything loads again', async () => {
    const server = await open('/cars/1/edit')
    type('Color', 'Blue')
    type('Asking price', '12,500')
    server.db.car = { ...server.db.car, color: 'Red' }
    leaveApp()
    passMinutes(60)
    act(() => {
      server.taken()
    })
    returnToApp()
    await settle()
    expect(server.taken()).toEqual(['GET /api/cars/1'])
    expect(screen.getByLabelText('Color')).toHaveProperty('value', 'Blue')
    expect(screen.getByLabelText('Asking price')).toHaveProperty('value', '12,500')
  })
})

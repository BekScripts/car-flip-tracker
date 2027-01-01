import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CarDetail } from '../api/cars.ts'
import type { LoanCar, LoanDetail, LoanSummary } from '../api/loans.ts'
import App from '../App.tsx'
import { addMonths, inOrder, interestPerDayCents } from '../domain/loans.ts'
import { formatDate, today } from '../format/date.ts'
import {
  jsonResponse,
  makeCar,
  makeResults,
  makeSaleAt,
  saleAtRequest,
  sentBody,
  stubApi,
} from '../testing.ts'
import { choose } from '../testing-server.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const loggedIn = () => jsonResponse(200, { email: 'owner@example.com' })
const noExpenses = () =>
  jsonResponse(200, {
    expenses: [],
    categories: [],
    spent_cents: 0,
    refunded_cents: 0,
    total_cents: 0,
  })

const camry = makeCar({
  stage: 'listed',
  purchase_price_cents: 900000,
  purchase_date: '2026-11-01',
})
const civic = makeCar({
  id: 2,
  make: 'Honda',
  model: 'Civic',
  stage: 'repair',
  purchase_price_cents: 500000,
  purchase_date: '2026-11-01',
})

function loanCar(car: CarDetail): LoanCar {
  const { id, year, make, model, trim, stage } = car
  return { id, year, make, model, trim, stage }
}

/** $10,000.00 at 7.30% for the Camry, with the December payment overdue. */
function makeLoan(fields: Partial<LoanDetail> = {}): LoanDetail {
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
    cars: [loanCar(camry)],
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
        car: loanCar(camry),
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
  }
}

function listOf(...loans: LoanSummary[]) {
  return {
    loans,
    owed_cents: loans.reduce((sum, loan) => sum + loan.payoff_cents, 0),
    due_this_month_cents: 86500,
    interest_paid_this_year_cents: 0,
  }
}

function open(path: string) {
  window.history.replaceState(null, '', path)
  render(<App />)
}

const type = (label: string, value: string, within_: HTMLElement = document.body) => {
  fireEvent.change(within(within_).getByLabelText(label), { target: { value } })
}

/** The last thing the toast said, without its buttons. */
const toast = () =>
  screen.getAllByRole('status').at(-1)?.querySelector('.toast__message')?.textContent
/** Whether the toast stays until it is closed. */
const toastStays = () => screen.queryByRole('button', { name: 'Close' }) !== null

describe('adding a loan', () => {
  it('for one car, from its page', async () => {
    const loan = makeLoan()
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, camry),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': noExpenses,
      'GET /api/loans': () => jsonResponse(200, listOf()),
      'GET /api/cars': () => jsonResponse(200, [camry, civic]),
      'POST /api/loans': () => jsonResponse(201, loan),
      'GET /api/loans/5': () => jsonResponse(200, loan),
    })
    open('/cars/1')

    const section = await screen.findByRole('region', { name: 'Loan' })
    expect(await within(section).findByText('No loan on this car.')).toBeDefined()
    fireEvent.click(within(section).getByRole('link', { name: 'Add loan' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Add a loan' })).toBeDefined()
    expect(window.location.search).toBe('?car=1')
    expect(screen.getByLabelText('Car')).toHaveProperty('value', '1')
    type('Lender', 'Westlake Floor Plan')
    type('Amount borrowed', '10,000')
    type('APR', '7.3')
    type('Term in months', '12')
    fireEvent.click(screen.getByRole('button', { name: 'Add loan' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Westlake Floor Plan' }),
    ).toBeDefined()
    expect(window.location.pathname).toBe('/loans/5')
    expect(sentBody(fetchMock, 'POST /api/loans')).toEqual({
      lender: 'Westlake Floor Plan',
      start_date: today(),
      principal_cents: 1000000,
      apr_basis_points: 730,
      monthly_payment_cents: null,
      term_months: 12,
      first_due_date: addMonths(today(), 1),
      fees_cents: 0,
      notes: '',
      shares: [{ car_id: 1, principal_cents: 1000000 }],
    })
  })

  it('split over two cars', async () => {
    const bidding = makeCar({ id: 3, make: 'Ford', model: 'Focus' })
    const loan = makeLoan({ cars: [loanCar(camry), loanCar(civic)] })
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars': () => jsonResponse(200, [camry, civic, bidding]),
      'POST /api/loans': () => jsonResponse(201, loan),
      'GET /api/loans/5': () => jsonResponse(200, loan),
    })
    open('/loans/new')

    const car = await screen.findByLabelText('Car')
    // A car not bought cannot be in a loan.
    expect(within(car).queryByRole('option', { name: /Focus/ })).toBeNull()
    fireEvent.change(car, { target: { value: '1' } })
    type('Lender', 'Westlake Floor Plan')
    type('Amount borrowed', '15,000')
    fireEvent.click(screen.getByRole('button', { name: 'Split it over more cars' }))
    expect(screen.getByLabelText('Car 1')).toHaveProperty('value', '1')
    expect(screen.getByLabelText('Part for car 1')).toHaveProperty('value', '15,000.00')
    type('Part for car 1', '9,000')
    fireEvent.change(screen.getByLabelText('Car 2'), { target: { value: '2' } })
    type('Part for car 2', '5,000')
    expect(screen.getByText(/\$1,000\.00 short of the amount borrowed/)).toBeDefined()
    type('Part for car 2', '6,000')
    expect(screen.getByText('The parts add up to the amount borrowed.')).toBeDefined()
    type('Monthly payment', '1,300')
    type('Term in months', '12')
    fireEvent.click(screen.getByRole('button', { name: 'Add loan' }))

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Westlake Floor Plan' }),
    ).toBeDefined()
    expect(sentBody(fetchMock, 'POST /api/loans')).toMatchObject({
      principal_cents: 1500000,
      apr_basis_points: null,
      monthly_payment_cents: 130000,
      shares: [
        { car_id: 1, principal_cents: 900000 },
        { car_id: 2, principal_cents: 600000 },
      ],
    })
  })
})

describe('editing a loan', () => {
  const share = (car: CarDetail, cents: number) => ({
    car: loanCar(car),
    principal_cents: cents,
    fees_cents: 0,
    balance_cents: cents,
    payoff_cents: cents,
    interest_cents: 0,
    paid_cents: 0,
  })
  const twoCars = () =>
    makeLoan({
      cars: [loanCar(camry), loanCar(civic)],
      shares: [share(camry, 600000), share(civic, 400000)],
    })

  function editingStubs(loan: LoanDetail) {
    return {
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, loan),
      'GET /api/cars': () => jsonResponse(200, [camry, civic]),
      'PATCH /api/loans/5': () => jsonResponse(200, loan),
    } as Record<string, () => Response | Promise<Response>>
  }

  it('fills in the loan, and works out the APR again when it is emptied', async () => {
    const fetchMock = stubApi(editingStubs(makeLoan()))
    open('/loans/5')

    fireEvent.click(await screen.findByRole('link', { name: 'Edit' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Edit loan' })).toBeDefined()
    expect(screen.getByLabelText('Lender')).toHaveProperty('value', 'Westlake Floor Plan')
    expect(screen.getByLabelText('Amount borrowed')).toHaveProperty('value', '10,000.00')
    expect(screen.getByLabelText('APR')).toHaveProperty('value', '7.30')
    expect(screen.getByLabelText('Monthly payment')).toHaveProperty('value', '865.00')
    expect(screen.getByLabelText('Car')).toHaveProperty('value', '1')
    expect(screen.getByLabelText('First payment due')).toHaveProperty('value', '2026-12-01')
    type('APR', '')
    type('Term in months', '24')
    type('Lender fees', '150')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(window.location.pathname).toBe('/loans/5')
    })
    expect(toast()).toBe('Saved the loan')
    expect(sentBody(fetchMock, 'PATCH /api/loans/5')).toEqual({
      lender: 'Westlake Floor Plan',
      start_date: '2026-11-01',
      principal_cents: 1000000,
      apr_basis_points: null,
      monthly_payment_cents: 86500,
      term_months: 24,
      first_due_date: '2026-12-01',
      fees_cents: 15000,
      notes: '',
      shares: [{ car_id: 1, principal_cents: 1000000 }],
    })
  })

  const fromBefore = /This is still the monthly payment from before you changed the/

  it(
    'says when the monthly payment is from before a change, and works it out again on request',
    async () => {
      const fetchMock = stubApi(editingStubs(makeLoan()))
      open('/loans/5/edit')

      await screen.findByLabelText('Amount borrowed')
      expect(screen.queryByText(fromBefore)).toBeNull()
      type('Amount borrowed', '15,000')
      expect(screen.getByText(fromBefore).textContent).toContain('you changed the amount.')
      type('Term in months', '24')
      expect(screen.getByText(fromBefore).textContent).toContain('you changed the amount and term.')

      // Back to what they were, nothing to say.
      type('Amount borrowed', '10,000')
      type('Term in months', '12')
      expect(screen.queryByText(fromBefore)).toBeNull()
      // A new payment typed in, nothing to say either.
      type('APR', '12')
      expect(screen.getByText(fromBefore).textContent).toContain('you changed the APR.')
      type('Monthly payment', '888.49')
      expect(screen.queryByText(fromBefore)).toBeNull()

      type('Monthly payment', '865')
      type('APR', '7.3')
      type('Amount borrowed', '15,000')
      fireEvent.click(screen.getByRole('button', { name: 'Work out the monthly payment again' }))
      expect(screen.getByLabelText('Monthly payment')).toHaveProperty('value', '')
      expect(screen.queryByText(fromBefore)).toBeNull()
      expect(screen.getByText('Worked out from the APR when you save.')).toBeDefined()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(toast()).toBe('Saved the loan')
      })
      expect(sentBody(fetchMock, 'PATCH /api/loans/5')).toMatchObject({
        principal_cents: 1500000,
        apr_basis_points: 730,
        monthly_payment_cents: null,
        shares: [{ car_id: 1, principal_cents: 1500000 }],
      })
    },
  )

  it('keeps the monthly payment when saved as it is, as it can be the lender’s', async () => {
    const fetchMock = stubApi(editingStubs(makeLoan()))
    open('/loans/5/edit')

    await screen.findByLabelText('Amount borrowed')
    type('Amount borrowed', '15,000')
    expect(screen.getByText(fromBefore)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(toast()).toBe('Saved the loan')
    })
    expect(sentBody(fetchMock, 'PATCH /api/loans/5')).toMatchObject({
      principal_cents: 1500000,
      monthly_payment_cents: 86500,
    })
  })

  it(
    'says nothing about the payment when only the notes change, or the APR is emptied',
    async () => {
      stubApi(editingStubs(makeLoan()))
      open('/loans/5/edit')

      await screen.findByLabelText('Notes')
      type('Notes', 'Rate checked with the lender')
      expect(screen.queryByText(fromBefore)).toBeNull()
      // An emptied APR is worked out from this payment, so the payment is meant to stay.
      type('Amount borrowed', '15,000')
      type('APR', '')
      expect(screen.queryByText(fromBefore)).toBeNull()
    },
  )

  it('changes the cars', async () => {
    const fetchMock = stubApi(editingStubs(twoCars()))
    open('/loans/5/edit')

    // A loan with several cars opens split, and a car can be taken out.
    expect(await screen.findByLabelText('Car 2')).toHaveProperty('value', '2')
    expect(screen.getByLabelText('Part for car 1')).toHaveProperty('value', '6,000.00')
    fireEvent.click(screen.getByRole('button', { name: 'Remove car 2' }))
    type('Part for car 1', '10,000')
    expect(screen.getByText('The parts add up to the amount borrowed.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(toast()).toBe('Saved the loan')
    })
    expect(sentBody(fetchMock, 'PATCH /api/loans/5')).toMatchObject({
      shares: [{ car_id: 1, principal_cents: 1000000 }],
    })
  })

  it('shows a refused change by its fields, and keeps what was typed', async () => {
    const replies = editingStubs(twoCars())
    replies['PATCH /api/loans/5'] = () =>
      jsonResponse(422, {
        detail: [
          {
            loc: ['body', 'start_date'],
            msg: 'Value error, A payment is dated before this. Change or delete it first',
          },
          {
            loc: ['body', 'shares'],
            msg: 'Value error, A payment was made for a car left out here. Change or delete it first',
          },
        ],
      })
    stubApi(replies)
    open('/loans/5/edit')

    await screen.findByLabelText('Start date')
    type('Start date', '2026-12-15')
    fireEvent.click(screen.getByRole('button', { name: 'Remove car 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const error = await screen.findByText('A payment is dated before this. Change or delete it first')
    expect(screen.getByLabelText('Start date').getAttribute('aria-describedby')).toContain(error.id)
    expect(screen.getByRole('alert').textContent).toContain(
      'Shares: A payment was made for a car left out here. Change or delete it first.',
    )
    expect(screen.getByLabelText('Start date')).toHaveProperty('value', '2026-12-15')
    expect(window.location.pathname).toBe('/loans/5/edit')
  })
})

describe('deleting a loan', () => {
  it('warns that its payments go with it', async () => {
    const payment = {
      id: 9,
      loan_id: 5,
      date: '2026-12-01',
      amount_cents: 86500,
      car_id: null,
      notes: null,
      with_sale: false,
      interest_cents: 1800,
      principal_cents: 84700,
      overpaid_cents: 0,
    }
    const loan = makeLoan({
      payments: [payment, { ...payment, id: 10, car_id: 1, with_sale: true }],
    })
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, loan),
      'DELETE /api/loans/5': () => new Response(null, { status: 204 }),
      'GET /api/loans': () => jsonResponse(200, listOf()),
    })
    open('/loans/5')

    fireEvent.click(await screen.findByRole('button', { name: 'Delete loan' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete this loan?' })
    expect(dialog.textContent).toContain(
      'Its 2 payments go with it, payoffs recorded with a sale included, and the cars’ results ' +
        'no longer count it. The cars stay. This cannot be undone.',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete loan' }))

    expect(await screen.findByText('No loans yet')).toBeDefined()
    expect(window.location.pathname).toBe('/loans')
    expect(toast()).toBe('Deleted the loan from Westlake Floor Plan')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)
  })
})

describe('the loans', () => {
  it('records a payment with what is due and today’s date filled in', async () => {
    const loan = makeLoan()
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, loan),
      'POST /api/loans/5/payments': () =>
        jsonResponse(201, { id: 9, loan_id: 5, amount_cents: 86500, warning: null }),
    }
    const fetchMock = stubApi(replies)
    open('/loans/5')

    // On the warning band, and announced.
    expect((await screen.findByRole('alert')).textContent).toBe('Overdue$865.00')
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }))
    const sheet = screen.getByRole('dialog', { name: 'Record payment' })
    expect(within(sheet).getByLabelText('Amount')).toHaveProperty('value', '865.00')
    expect(within(sheet).getByLabelText('Date paid')).toHaveProperty('value', today())
    // One car, so nothing to choose.
    expect(within(sheet).queryByLabelText('For')).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Record payment' }))

    await waitFor(() => {
      expect(toast()).toBe('Recorded $865.00')
    })
    expect(toastStays()).toBe(false)
    expect(sentBody(fetchMock, 'POST /api/loans/5/payments')).toEqual({
      date: today(),
      amount_cents: 86500,
      car_id: null,
      notes: '',
    })
  })

  it('says so when a payment is above the payoff', async () => {
    const loan = makeLoan({ overdue_cents: 0, next_due: null, payoff_cents: 0 })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, loan),
      'POST /api/loans/5/payments': () =>
        jsonResponse(201, {
          id: 9,
          loan_id: 5,
          amount_cents: 5000,
          warning: 'This is more than the payoff amount on that date.',
        }),
    })
    open('/loans/5')

    expect(await screen.findByText('Paid off. Nothing more is due.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }))
    const sheet = screen.getByRole('dialog', { name: 'Record payment' })
    expect(within(sheet).getByLabelText('Amount')).toHaveProperty('value', '')
    type('Amount', '50', sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Record payment' }))

    await waitFor(() => {
      expect(toast()).toBe('Recorded $50.00. This is more than the payoff amount on that date.')
    })
    expect(toastStays()).toBe(true)
  })

  it('shows on the car page what the loan costs a day', async () => {
    const loan = makeLoan()
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, camry),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': noExpenses,
      'GET /api/loans': () => jsonResponse(200, listOf(loan)),
      'GET /api/loans/5': () => jsonResponse(200, loan),
    })
    open('/cars/1')

    const section = await screen.findByRole('region', { name: 'Loan' })
    expect(within(section).getByRole('link', { name: 'Westlake Floor Plan' })).toBeDefined()
    // $10,000.00 x 7.30% / 365 = $2.00 a day.
    expect(section.textContent).toContain(
      'Payoff today$10,116.00Principal left$10,000.00Interest a day$2.00',
    )
  })
})

describe('the loans list', () => {
  const payment = {
    id: 9,
    loan_id: 5,
    date: '2026-12-01',
    amount_cents: 86500,
    car_id: null,
    notes: null,
    with_sale: false,
    interest_cents: 1800,
    principal_cents: 84700,
    overpaid_cents: 0,
  }

  it('shows a panel per loan: overdue first, then by the next due date, finished last', async () => {
    const overdue = makeLoan({ progress_basis_points: 715 })
    const later = makeLoan({
      id: 6,
      lender: 'Credit Union',
      overdue_cents: 0,
      next_due: { date: '2027-01-20', amount_cents: 41667 },
    })
    const sooner = makeLoan({
      id: 7,
      lender: 'Bank of the West',
      overdue_cents: 0,
      next_due: { date: '2027-01-05', amount_cents: 86500 },
    })
    const nothingDue = makeLoan({
      id: 8,
      lender: 'Ally',
      overdue_cents: 0,
      next_due: null,
      payoff_cents: 120000,
      progress_basis_points: 8800,
    })
    const paidOff = makeLoan({
      id: 9,
      lender: 'NextGear',
      overdue_cents: 0,
      next_due: null,
      payoff_cents: 0,
      progress_basis_points: 10000,
    })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans': () =>
        jsonResponse(200, listOf(later, nothingDue, overdue, paidOff, sooner)),
    })
    open('/loans')

    await screen.findByRole('link', { name: 'Westlake Floor Plan' })
    expect(screen.getAllByRole('listitem').map((panel) => panel.textContent)).toEqual([
      'Westlake Floor Plan2018 Toyota CamryPayoff today$10,116.007.15% paid offOverdue$865.00',
      'Bank of the West2018 Toyota CamryPayoff today$10,116.00Due Jan 5, 2027$865.000% paid off',
      'Credit Union2018 Toyota CamryPayoff today$10,116.00Due Jan 20, 2027$416.670% paid off',
      'Ally2018 Toyota CamryPayoff today$1,200.00Nothing more due88% paid off',
      'NextGear2018 Toyota CamryPaid off',
    ])
    expect(screen.getByText('Total owed').parentElement?.textContent).toContain('$31,548.00')
    expect(screen.getByText(/Not every lender does this/)).toBeDefined()
    expect(screen.getByText(/The lender’s statement is the final word/)).toBeDefined()
  })

  it('has one link per loan, named by the lender', async () => {
    const shared = makeLoan({ cars: [loanCar(camry), loanCar(civic)] })
    const onTime = makeLoan({ id: 6, lender: 'Credit Union', overdue_cents: 0 })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans': () => jsonResponse(200, listOf(onTime, shared)),
    })
    open('/loans')

    const panels = await screen.findAllByRole('listitem')
    const links = panels.map((panel) => within(panel).getAllByRole('link'))
    expect(links.map((each) => each.map((link) => link.textContent))).toEqual([
      ['Westlake Floor Plan'],
      ['Credit Union'],
    ])
    expect(links.map(([link]) => link?.getAttribute('href'))).toEqual(['/loans/5', '/loans/6'])
    // Every car of a shared loan, by name.
    expect(panels[0]?.textContent).toContain('2018 Toyota Camry, 2018 Honda Civic')
    expect(screen.getByRole('link', { name: 'Add loan' }).querySelector('svg')).not.toBeNull()
  })

  it('shows a loan’s parts in order, with what was agreed and what was paid', async () => {
    const loan = makeLoan({
      fees_cents: 15000,
      notes: 'Call before the 5th.',
      paid_cents: 86500,
      paid_principal_cents: 84700,
      paid_interest_cents: 1800,
      payments: [payment],
    })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, loan),
    })
    open('/loans/5')

    const due = await screen.findByRole('region', { name: 'Due' })
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Due',
      'Loan',
      'Car',
      'Payments',
    ])
    const parts = [
      screen.getByText('Payoff today', { selector: '.stat dt' }),
      due,
      screen.getByRole('region', { name: 'Loan' }),
      screen.getByRole('region', { name: 'Car' }),
      screen.getByRole('region', { name: 'Payments' }),
      screen.getByRole('button', { name: 'Delete loan' }),
    ]
    // Each part comes after the one before it in the page.
    expect(
      parts.slice(1).map((part, i) => parts[i]?.compareDocumentPosition(part)),
    ).toEqual(parts.slice(1).map(() => Node.DOCUMENT_POSITION_FOLLOWING))

    expect(within(due).getByRole('alert').textContent).toBe('Overdue$865.00')
    expect(due.textContent).toContain('Next payment: $865.00 on Jan 1, 2027')
    expect(due.textContent).toContain('Not every lender does this.')
    expect(within(due).getByRole('button', { name: 'Record payment' }).className).toBe(
      'button button--primary',
    )
    const [agreed, paid, notes] = screen
      .getByRole('region', { name: 'Loan' })
      .querySelectorAll('.ledger')
    expect(agreed?.textContent).toBe(
      'Amount$10,000.00Rate7.3% APRMonthly payment$865.00Term12 monthsStartedNov 1, 2026' +
        'First dueDec 1, 2026Lender fees$150.00',
    )
    expect(paid?.textContent).toBe('To principal$847.00To interest$18.00Paid so far$865.00')
    expect(notes?.textContent).toBe('NotesCall before the 5th.')
    expect(screen.getByRole('region', { name: 'Car' }).textContent).toBe(
      'Car2018 Toyota Camry$10,000.00 of the loan, $10,000.00 leftPayoff today $10,116.00',
    )
    expect(screen.getByRole('region', { name: 'Payments' }).textContent).toContain(
      'Dec 1, 2026$847.00 principal, $18.00 interest$865.00',
    )
    expect(screen.getByRole('link', { name: 'Edit' }).querySelector('svg')).not.toBeNull()
    expect(parts.at(-1)?.className).toBe('button button--danger')

    fireEvent.click(screen.getByRole('button', { name: /^Dec 1, 2026/ }))
    const sheet = screen.getByRole('dialog', { name: 'Edit payment' })
    const deletePayment = within(sheet).getByRole('button', { name: 'Delete payment' })
    expect(deletePayment.className).toBe('button button--danger')
    fireEvent.click(deletePayment)
    expect(screen.getByRole('dialog', { name: 'Delete this payment?' }).textContent).toContain(
      '$865.00 paid on Dec 1, 2026. Every later payment is split again.',
    )
  })

  it('gives the focus to Record payment once a payment is deleted', async () => {
    const replies = {
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, makeLoan({ payments: [payment] })),
      'DELETE /api/loan-payments/9': () => new Response(null, { status: 204 }),
    }
    stubApi(replies)
    open('/loans/5')
    fireEvent.click(await screen.findByRole('button', { name: /^Dec 1, 2026/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete payment' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete this payment?' })
    const confirm = within(dialog).getByRole('button', { name: 'Delete payment' })
    confirm.focus()

    replies['GET /api/loans/5'] = () => jsonResponse(200, makeLoan())
    fireEvent.click(confirm)

    expect(await screen.findByText('No payments yet')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Record payment' }))
  })

  it('leaves out what is empty, and shows a payment above the payoff as a paid part', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, makeLoan()),
      'GET /api/loans/6': () =>
        jsonResponse(
          200,
          makeLoan({
            id: 6,
            overdue_cents: 0,
            next_due: null,
            payoff_cents: 0,
            balance_cents: 0,
            paid_cents: 1021600,
            paid_principal_cents: 1000000,
            paid_interest_cents: 16600,
            paid_overpaid_cents: 5000,
            shares: makeLoan().shares.map((share) => ({
              ...share,
              balance_cents: 0,
              payoff_cents: 0,
            })),
          }),
        ),
    })
    open('/loans/5')

    const terms = await screen.findByRole('region', { name: 'Loan' })
    expect(terms.textContent).not.toContain('Lender fees')
    expect(terms.textContent).not.toContain('Notes')
    expect(terms.querySelectorAll('.ledger')[1]?.textContent).toBe(
      'To principal$0.00To interest$0.00Paid so far$0.00',
    )
    cleanup()

    open('/loans/6')
    expect(await screen.findByText('Paid off. Nothing more is due.')).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.getByRole('region', { name: 'Loan' }).querySelectorAll('.ledger')[1]?.textContent,
    ).toBe('To principal$10,000.00To interest$166.00Above payoff$50.00Paid so far$10,216.00')
    expect(screen.getByRole('region', { name: 'Car' }).textContent).toBe(
      'Car2018 Toyota Camry$10,000.00 of the loan, $0.00 leftPaid off',
    )
  })

  it('shows each car of a loan shared by two cars', async () => {
    const share = (car: CarDetail, principal: number, payoff: number) => ({
      car: loanCar(car),
      principal_cents: principal,
      fees_cents: 0,
      balance_cents: principal,
      payoff_cents: payoff,
      interest_cents: payoff - principal,
      paid_cents: 0,
    })
    const loan = makeLoan({
      cars: [loanCar(camry), loanCar(civic)],
      shares: [share(camry, 600000, 606960), share(civic, 400000, 404640)],
      payments: [{ ...payment, car_id: 2, with_sale: true }],
    })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, loan),
    })
    open('/loans/5')

    const cars = await screen.findByRole('region', { name: 'Cars' })
    expect(
      within(cars)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([
      '2018 Toyota Camry$6,000.00 of the loan, $6,000.00 leftPayoff today $6,069.60',
      '2018 Honda Civic$4,000.00 of the loan, $4,000.00 leftPayoff today $4,046.40',
    ])
    expect(screen.getByRole('region', { name: 'Payments' }).textContent).toContain(
      'Dec 1, 20262018 Honda Civic only · $847.00 principal, $18.00 interest$865.00With sale',
    )
  })
})

describe('the focus, when a button goes away as it is pressed', () => {
  it('goes to car 2 when a loan is split, and to the car in the place of a removed one', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars': () => jsonResponse(200, [camry, civic]),
    })
    open('/loans/new')

    fireEvent.click(await screen.findByRole('button', { name: 'Split it over more cars' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Car 2'))

    fireEvent.click(screen.getByRole('button', { name: 'Add another car' }))
    type('Part for car 3', '1,000')
    fireEvent.click(screen.getByRole('button', { name: 'Remove car 2' }))
    // The third car moved up into its place.
    expect(document.activeElement).toBe(screen.getByLabelText('Car 2'))
    expect(screen.getByLabelText('Part for car 2')).toHaveProperty('value', '1,000.00')

    fireEvent.click(screen.getByRole('button', { name: 'Add another car' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove car 3' }))
    // Nothing took the place of the last one, so the one before it.
    expect(document.activeElement).toBe(screen.getByLabelText('Car 2'))
    expect(screen.queryByLabelText('Car 3')).toBeNull()
  })

  it('goes to the monthly payment when it is to be worked out again', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/loans/5': () => jsonResponse(200, makeLoan()),
      'GET /api/cars': () => jsonResponse(200, [camry, civic]),
    })
    open('/loans/5/edit')

    await screen.findByLabelText('Amount borrowed')
    type('Amount borrowed', '15,000')
    fireEvent.click(screen.getByRole('button', { name: 'Work out the monthly payment again' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Monthly payment'))
  })
})

describe('selling a car with a loan', () => {
  const payoffsOn = (date: string, cents: number, laterOverpaid = 0) => ({
    date,
    payoffs: [
      {
        loan_id: 5,
        lender: 'Westlake Floor Plan',
        amount_cents: cents,
        later_overpaid_cents: laterOverpaid,
      },
    ],
    total_cents: cents,
  })
  const url = (date: string) => `/api/cars/1/payoffs?date=${date}`

  function sellingStubs() {
    return {
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, camry),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': noExpenses,
      'GET /api/loans': () => jsonResponse(200, listOf(makeLoan())),
      'GET /api/loans/5': () => jsonResponse(200, makeLoan()),
      [`GET ${url(today())}`]: () => jsonResponse(200, payoffsOn(today(), 1011600)),
      [saleAtRequest(1500000, today())]: () =>
        jsonResponse(
          200,
          makeSaleAt(1500000, [488400, 4830, 488400], {
            cents: 1011600,
            figures: [488400, 4830, 488400],
          }),
        ),
    } as Record<string, () => Response | Promise<Response>>
  }

  const posted = (fetchMock: ReturnType<typeof stubApi>) =>
    fetchMock.mock.calls.some(
      ([path, init]) => path === '/api/cars/1/sale' && init?.method === 'POST',
    )

  it('saves no sale until the car’s loans are checked', async () => {
    const replies = sellingStubs()
    let answer: (response: Response) => void = () => undefined
    replies[`GET ${url(today())}`] = () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      })
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    type('Sale price', '15,000', sheet)

    // In the place of the switch, while the check is slow.
    expect(within(sheet).getByText('Checking this car’s loans…')).toBeDefined()
    // And no figures yet, as it is not known whether a loan is paid off.
    expect(
      within(sheet).getByText('The profit and cash left show once this car’s loans are checked.'),
    ).toBeDefined()
    const button = within(sheet).getByRole('button', { name: 'Mark as sold' })
    expect(button).toHaveProperty('disabled', true)
    // Enter submits the form anyway, and is refused too.
    const form = sheet.querySelector('form')
    if (form) fireEvent.submit(form)
    expect(await within(sheet).findByText(/loans are not checked yet/)).toBeDefined()
    expect(posted(fetchMock)).toBe(false)

    answer(jsonResponse(200, payoffsOn(today(), 1011600)))
    const payOff = await within(sheet).findByLabelText('Pay off this car’s loan from the sale')
    expect(payOff).toHaveProperty('checked', true)
    expect(within(sheet).queryByText('Checking this car’s loans…')).toBeNull()
    expect(button).toHaveProperty('disabled', false)
    fireEvent.click(button)

    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(toastStays()).toBe(false)
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({ pay_off_loans: true })
  })

  it('says when the car’s loans could not be checked, and tries again', async () => {
    const replies = sellingStubs()
    replies[`GET ${url(today())}`] = () => jsonResponse(500, {})
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    type('Sale price', '15,000', sheet)

    const alert = await within(sheet).findByRole('alert')
    expect(alert.textContent).toContain('Could not check this car’s loans')
    expect(within(sheet).getByRole('button', { name: 'Mark as sold' })).toHaveProperty(
      'disabled',
      true,
    )
    expect(within(sheet).queryByLabelText('Pay off this car’s loan from the sale')).toBeNull()

    replies[`GET ${url(today())}`] = () => jsonResponse(200, payoffsOn(today(), 1011600))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Try again' }))

    expect(
      await within(sheet).findByLabelText('Pay off this car’s loan from the sale'),
    ).toHaveProperty('checked', true)
    expect(within(sheet).queryByRole('alert')).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))
    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({ pay_off_loans: true })
  })

  it('sells a car without a loan without asking about one', async () => {
    const replies = sellingStubs()
    replies[`GET ${url(today())}`] = () =>
      jsonResponse(200, { date: today(), payoffs: [], total_cents: 0 })
    replies[saleAtRequest(1500000, today())] = () =>
      jsonResponse(200, makeSaleAt(1500000, [500000, 5000, 1500000]))
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    type('Sale price', '15,000', sheet)
    const button = within(sheet).getByRole('button', { name: 'Mark as sold' })
    await waitFor(() => {
      expect(button).toHaveProperty('disabled', false)
    })

    expect(within(sheet).queryByLabelText('Pay off this car’s loan from the sale')).toBeNull()
    expect(within(sheet).queryByText(/Checking this car’s loans/)).toBeNull()
    expect(await within(sheet).findByText('Cash left $15,000.00')).toBeDefined()
    fireEvent.click(button)
    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({ pay_off_loans: false })
  })

  it('pays off the car’s share by default, with the cash left for the date on screen', async () => {
    const replies = sellingStubs()
    let answer: (response: Response) => void = () => undefined
    replies[`GET ${url('2026-12-01')}`] = () =>
      new Promise<Response>((resolve) => {
        answer = resolve
      })
    replies[saleAtRequest(1500000, '2026-12-01')] = () =>
      jsonResponse(
        200,
        makeSaleAt(1500000, [488400, 4830, 488400], {
          cents: 1006000,
          figures: [494000, 4911, 494000],
        }),
      )
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    const payOff = await within(sheet).findByLabelText('Pay off this car’s loan from the sale')
    expect(payOff).toHaveProperty('checked', true)
    type('Sale price', '15,000', sheet)
    expect(await within(sheet).findByText('Cash left $4,884.00')).toBeDefined()

    // Another date: the old amount goes while the new one is worked out.
    type('Sale date', '2026-12-01', sheet)
    expect(await within(sheet).findByText('Working out the payoff on Dec 1, 2026…')).toBeDefined()
    expect(within(sheet).queryByText(/Cash left/)).toBeNull()
    answer(jsonResponse(200, payoffsOn('2026-12-01', 1006000)))
    expect(await within(sheet).findByText('Cash left $4,940.00')).toBeDefined()
    expect(
      within(sheet).getByText('Payoff on Dec 1, 2026: $10,060.00 to Westlake Floor Plan.'),
    ).toBeDefined()

    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))
    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({
      sale_price_cents: 1500000,
      sale_date: '2026-12-01',
      pay_off_loans: true,
    })
  })

  it('shows no amount when the payoff cannot be worked out, and can leave the loan open', async () => {
    const replies = sellingStubs()
    replies[`GET ${url('2026-12-01')}`] = () => jsonResponse(500, {})
    replies[saleAtRequest(1500000, '2026-12-01')] = () => jsonResponse(500, {})
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    type('Sale price', '15,000', sheet)
    await within(sheet).findByText('Cash left $4,884.00')
    type('Sale date', '2026-12-01', sheet)

    expect(await within(sheet).findByText(/Could not work out the payoff/)).toBeDefined()
    expect(within(sheet).queryByText(/Cash left/)).toBeNull()
    expect(within(sheet).queryByText(/\$10,116\.00/)).toBeNull()

    fireEvent.click(within(sheet).getByLabelText('Pay off this car’s loan from the sale'))
    expect(within(sheet).getByText(/The loan stays open/)).toBeDefined()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))
    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({ pay_off_loans: false })
  })

  it('warns when the payoff would make a later payment count as loan cost', async () => {
    const replies = sellingStubs()
    replies[`GET ${url('2026-12-01')}`] = () =>
      jsonResponse(200, payoffsOn('2026-12-01', 1000000, 50000))
    replies[saleAtRequest(1500000, '2026-12-01')] = () =>
      jsonResponse(
        200,
        makeSaleAt(1500000, [488400, 4830, 488400], {
          cents: 1000000,
          figures: [450000, 4286, 450000],
        }),
      )
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    type('Sale price', '15,000', sheet)
    await within(sheet).findByText('Cash left $4,884.00')
    // Nothing is paid after today.
    expect(within(sheet).queryByRole('alert')).toBeNull()

    type('Sale date', '2026-12-01', sheet)
    const warning = await within(sheet).findByRole('alert')
    expect(warning.textContent).toBe(
      '$500.00 paid to Westlake Floor Plan after Dec 1, 2026 would be above the payoff, and ' +
        'count as loan cost that lowers the profit. Check the sale date, or leave the payoff off.',
    )

    // Leaving the payoff off, nothing is overpaid.
    const payOff = within(sheet).getByLabelText('Pay off this car’s loan from the sale')
    fireEvent.click(payOff)
    expect(within(sheet).queryByRole('alert')).toBeNull()
    // It still sells with the payoff.
    fireEvent.click(payOff)
    expect(await within(sheet).findByRole('alert')).toBeDefined()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))
    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({
      sale_date: '2026-12-01',
      pay_off_loans: true,
    })
  })

  const outcome = (sheet: HTMLElement) => sheet.querySelector('.sale-outcome')?.textContent
  const saleAtRequests = (fetchMock: ReturnType<typeof stubApi>) =>
    fetchMock.mock.calls.map(([path]) => path).filter((path) => path.includes('/sale-at?'))

  async function openSheet() {
    open('/cars/1')
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }))
    const sheet = screen.getByRole('dialog', { name: 'Mark as sold' })
    await within(sheet).findByLabelText('Pay off this car’s loan from the sale')
    return sheet
  }

  // The table of issue #109: the right figures, as the API works them out.
  it.each([
    ['today, with a cost dated today', today(), 377277, 7218, 577277],
    ['December 1, with a cost on December 10', '2026-12-01', 381567, 7361, 581567],
    ['December 1, recorded later', '2026-12-01', 391567, 7702, 591567],
  ])('says the same as the result: %s', async (_, date, profit, basisPoints, cashLeft) => {
    const replies = sellingStubs()
    const figures = [profit, basisPoints, cashLeft] as const
    replies[`GET ${url(date)}`] = () => jsonResponse(200, payoffsOn(date, 308433))
    // Leaving the loan open, its interest counts up to today.
    replies[saleAtRequest(900000, today())] = replies[saleAtRequest(900000, date)] = () =>
      jsonResponse(
        200,
        makeSaleAt(900000, [365000, 6822, 565000], { cents: 308433, figures }),
      )
    const saleDone = { ...camry, stage: 'sold', sale_price_cents: 900000, sale_date: date }
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, saleDone)
    const fetchMock = stubApi(replies)
    const sheet = await openSheet()
    type('Sale price', '9,000', sheet)
    type('Sale date', date, sheet)

    const money = (cents: number) =>
      (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    const percent = String(basisPoints / 100)
    await waitFor(() => {
      expect(outcome(sheet)).toBe(
        `Profit +${money(profit)}Return ${percent}%Cash left ${money(cashLeft)}`,
      )
    })

    replies['GET /api/cars/1'] = () => jsonResponse(200, saleDone)
    replies['GET /api/cars/1/results'] = () =>
      jsonResponse(
        200,
        makeResults({
          profit_cents: profit,
          return_basis_points: basisPoints,
          cash_left_cents: cashLeft,
          money_tied_up_cents: null,
        }),
      )
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))
    const result = await screen.findByRole('region', { name: 'Result' })
    await waitFor(() => {
      expect(result.textContent).toContain(`Profit+${money(profit)}Return ${percent}%`)
    })
    expect(result.textContent).toContain(`Cash left${money(cashLeft)}`)
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({
      sale_date: date,
      pay_off_loans: true,
    })
  })

  it('shows the figures with the loan left open once the payoff is off', async () => {
    const replies = sellingStubs()
    replies[saleAtRequest(1500000, today())] = () =>
      jsonResponse(
        200,
        makeSaleAt(1500000, [-1, 0, 488401], { cents: 1011600, figures: [100, 1, 488400] }),
      )
    const fetchMock = stubApi(replies)
    const sheet = await openSheet()
    type('Sale price', '15,000', sheet)
    await waitFor(() => {
      expect(outcome(sheet)).toBe('Profit +$1.00Return 0.01%Cash left $4,884.00')
    })

    fireEvent.click(within(sheet).getByLabelText('Pay off this car’s loan from the sale'))

    // One answer holds both, so nothing is worked out again.
    expect(outcome(sheet)).toBe('Loss −\u2060$0.01Return 0%Cash left $4,884.01')
    expect(saleAtRequests(fetchMock)).toHaveLength(1)
  })

  it('asks only once typing stops, and never shows an answer to something older', async () => {
    const replies = sellingStubs()
    const answers: Record<string, (response: Response) => void> = {}
    const slow = (key: string) => () =>
      new Promise<Response>((resolve) => {
        answers[key] = resolve
      })
    replies[saleAtRequest(1500000, today())] = slow('old')
    replies[saleAtRequest(1500000, today(), 30000)] = slow('new')
    const fetchMock = stubApi(replies)
    const sheet = await openSheet()
    expect(outcome(sheet)).toBe('')
    for (const typed of ['1', '15', '150', '1500', '15000']) type('Sale price', typed, sheet)
    expect(outcome(sheet)).toBe('Working it out…')
    await waitFor(() => {
      expect(answers.old).toBeDefined()
    })
    expect(saleAtRequests(fetchMock)).toHaveLength(1)

    type('Selling fees', '300', sheet)
    await waitFor(() => {
      expect(answers.new).toBeDefined()
    })
    const at = (profit: number) =>
      jsonResponse(
        200,
        makeSaleAt(1500000, [profit, 100, 1], { cents: 1011600, figures: [profit, 100, 1] }),
      )
    // The new one first, then the old one.
    answers.new?.(at(458400))
    await waitFor(() => {
      expect(outcome(sheet)).toContain('Profit +$4,584.00')
    })
    answers.old?.(at(488400))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(outcome(sheet)).toContain('Profit +$4,584.00')

    // An old answer does not come back either for what is typed next.
    type('Sale price', '16000', sheet)
    expect(outcome(sheet)).toBe('Working it out…')
  })

  it('shows no figures when they cannot be worked out, and can still be saved', async () => {
    const replies = sellingStubs()
    replies[saleAtRequest(1600000, today())] = () => jsonResponse(500, {})
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    const fetchMock = stubApi(replies)
    const sheet = await openSheet()
    type('Sale price', '15,000', sheet)
    await within(sheet).findByText('Cash left $4,884.00')

    type('Sale price', '16,000', sheet)

    await waitFor(() => {
      expect(outcome(sheet)).toBe(
        'Could not work out the profit and cash left. They are worked out again when you save.',
      )
    })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))
    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
    expect(sentBody(fetchMock, 'POST /api/cars/1/sale')).toMatchObject({
      sale_price_cents: 1600000,
      pay_off_loans: true,
    })
  })

  it('can be saved while the figures are still worked out', async () => {
    const replies = sellingStubs()
    replies[saleAtRequest(1500000, today())] = () => new Promise<Response>(() => undefined)
    replies['POST /api/cars/1/sale'] = () => jsonResponse(200, { ...camry, stage: 'sold' })
    stubApi(replies)
    const sheet = await openSheet()
    type('Sale price', '15,000', sheet)
    expect(outcome(sheet)).toBe('Working it out…')

    fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as sold' }))

    await waitFor(() => {
      expect(toast()).toBe('Marked as sold')
    })
  })

  it('says when the loan cannot be paid off on the sale date', async () => {
    const replies = sellingStubs()
    const later = addMonths(today(), 1)
    replies[`GET ${url(later)}`] = () => jsonResponse(200, payoffsOn(later, 1012000))
    replies[saleAtRequest(1500000, later)] = () =>
      jsonResponse(
        200,
        makeSaleAt(1500000, [480000, 4700, 480000], { cents: 1012000, figures: null }),
      )
    stubApi(replies)
    const sheet = await openSheet()
    type('Sale price', '15,000', sheet)
    type('Sale date', later, sheet)

    await waitFor(() => {
      expect(outcome(sheet)).toBe(
        `This car’s loan cannot be paid off on ${formatDate(later)}. Change the sale date, or ` +
          'leave the payoff off.',
      )
    })
    fireEvent.click(within(sheet).getByLabelText('Pay off this car’s loan from the sale'))
    expect(outcome(sheet)).toBe('Profit +$4,800.00Return 47%Cash left $4,800.00')
  })

  it('shows no figures for what cannot be read or is not there', async () => {
    const fetchMock = stubApi(sellingStubs())
    const sheet = await openSheet()
    type('Sale price', '15,000', sheet)
    await within(sheet).findByText('Cash left $4,884.00')

    // Not the figures without fees.
    type('Selling fees', '3oo', sheet)
    expect(outcome(sheet)).toMatch(/^The selling fees cannot be read/)
    type('Selling fees', '', sheet)
    type('Sale date', '', sheet)
    expect(outcome(sheet)).toBe('Fill in the sale date to see the profit and cash left.')
    type('Sale price', '', sheet)
    expect(outcome(sheet)).toBe('')
    expect(saleAtRequests(fetchMock)).toHaveLength(1)
  })

  const sold = makeCar({
    ...camry,
    stage: 'sold',
    sale_price_cents: 1500000,
    sale_date: '2026-12-20',
  })
  const soldResults = makeResults({
    profit_cents: 400000,
    return_basis_points: 4000,
    money_tied_up_cents: null,
    cash_left_cents: 488400,
  })
  const withPayoff = makeLoan({
    payments: [
      {
        id: 9,
        loan_id: 5,
        date: '2026-12-20',
        amount_cents: 1011600,
        car_id: 1,
        notes: null,
        with_sale: true,
        interest_cents: 11600,
        principal_cents: 1000000,
        overpaid_cents: 0,
      },
    ],
  })

  it('says which payoffs undoing the sale deletes', async () => {
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, sold),
      'GET /api/cars/1/results': () => jsonResponse(200, soldResults),
      'GET /api/cars/1/expenses': noExpenses,
      'GET /api/loans': () => jsonResponse(200, listOf(withPayoff)),
      'GET /api/loans/5': () => jsonResponse(200, withPayoff),
      'DELETE /api/cars/1/sale': () =>
        jsonResponse(200, {
          ...camry,
          deleted_payoffs: [{ loan_id: 5, lender: 'Westlake Floor Plan', amount_cents: 1011600 }],
        }),
    })
    open('/cars/1')

    const result = await screen.findByRole('region', { name: 'Result' })
    expect(await within(result).findByText('$4,884.00')).toBeDefined()
    await choose('More', 'Undo sale')
    const dialog = screen.getByRole('dialog', { name: 'Undo this sale?' })
    expect(
      await within(dialog).findByText(
        /recorded with the sale is deleted too: \$10,116\.00 to Westlake Floor Plan/,
      ),
    ).toBeDefined()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo sale' }))

    const undone = 'Sale undone. Deleted the loan payoff of $10,116.00 to Westlake Floor Plan.'
    await waitFor(() => {
      expect(toast()).toBe(undone)
    })
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true)

    // It stays on another screen, until it is closed.
    fireEvent.click(screen.getByRole('link', { name: 'Loans' }))
    expect(await screen.findByRole('heading', { name: 'Loans' })).toBeDefined()
    expect(toast()).toBe(undone)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(toast()).toBeUndefined()
  })

  it('says what a new sale date did to the payoffs', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, sold),
      'GET /api/cars/1/results': () => jsonResponse(200, soldResults),
      'GET /api/cars/1/expenses': noExpenses,
      'GET /api/loans': () => jsonResponse(200, listOf(withPayoff)),
      'GET /api/loans/5': () => jsonResponse(200, withPayoff),
      'PATCH /api/cars/1/sale': () =>
        jsonResponse(200, {
          ...sold,
          sale_date: '2026-12-18',
          moved_payoffs: [
            {
              loan_id: 5,
              lender: 'Westlake Floor Plan',
              old_date: '2026-12-20',
              old_amount_cents: 1011600,
              new_date: '2026-12-18',
              new_amount_cents: 1011200,
              later_overpaid_cents: 0,
            },
          ],
          deleted_payoffs: [],
          kept_payoffs: [
            { loan_id: 6, lender: 'Credit Union', date: '2026-12-21', amount_cents: 150000 },
          ],
        }),
    })
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Edit sale' }))
    const sheet = screen.getByRole('dialog', { name: 'Edit sale' })
    // Editing a sale offers no new payoff.
    expect(within(sheet).queryByLabelText(/Pay off/)).toBeNull()
    type('Sale date', '2026-12-18', sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(toast()).toBe(
        'Sale saved. Moved the Westlake Floor Plan payoff to Dec 18, 2026: $10,112.00, was ' +
          '$10,116.00. Left the Credit Union payoff of $1,500.00 on Dec 21, 2026 as you changed it.',
      )
    })
    expect(toastStays()).toBe(true)
  })
})

describe('a new sale date before a later payment', () => {
  it('says in the toast what the moved payoff makes it overpay', async () => {
    const sold = makeCar({
      ...camry,
      stage: 'sold',
      sale_price_cents: 1500000,
      sale_date: '2026-12-20',
    })
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/cars/1': () => jsonResponse(200, sold),
      'GET /api/cars/1/results': () => jsonResponse(200, makeResults()),
      'GET /api/cars/1/expenses': noExpenses,
      'GET /api/loans': () => jsonResponse(200, listOf(makeLoan())),
      'GET /api/loans/5': () => jsonResponse(200, makeLoan()),
      'PATCH /api/cars/1/sale': () =>
        jsonResponse(200, {
          ...sold,
          sale_date: '2026-12-01',
          moved_payoffs: [
            {
              loan_id: 5,
              lender: 'Westlake Floor Plan',
              old_date: '2026-12-20',
              old_amount_cents: 950000,
              new_date: '2026-12-01',
              new_amount_cents: 1000000,
              later_overpaid_cents: 50000,
            },
          ],
          deleted_payoffs: [],
          kept_payoffs: [],
        }),
    })
    open('/cars/1')

    fireEvent.click(await screen.findByRole('button', { name: 'Edit sale' }))
    const sheet = screen.getByRole('dialog', { name: 'Edit sale' })
    type('Sale date', '2026-12-01', sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(toast()).toBe(
        'Sale saved. Moved the Westlake Floor Plan payoff to Dec 1, 2026: $10,000.00, was ' +
          '$9,500.00. $500.00 paid to Westlake Floor Plan after Dec 1, 2026 is now above the ' +
          'payoff and counts as loan cost. Check the sale date.',
      )
    })
    expect(toastStays()).toBe(true)
  })
})

describe('loan helpers', () => {
  it.each([
    [1_000_000, 730, 200],
    // 1,825,000 / 3,650,000 is exactly half a cent, which rounds up.
    [2_500, 730, 1],
    [2_499, 730, 0],
    [1_000_000, 0, 0],
  ])('interest a day on %i at %i is %i cents', (principal, apr, cents) => {
    expect(interestPerDayCents(principal, apr)).toBe(cents)
  })

  it.each([
    ['2026-01-31', 1, '2026-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2026-12-15', 1, '2027-01-15'],
    ['2026-03-31', 13, '2027-04-30'],
  ])('%s and %i months is %s', (date, months, result) => {
    expect(addMonths(date, months)).toBe(result)
  })

  it('puts overdue loans first, then by the next due date, and finished ones last', () => {
    const due = (id: number, date: string | null, overdue = 0) =>
      makeLoan({
        id,
        overdue_cents: overdue,
        next_due: date === null ? null : { date, amount_cents: 1 },
      })
    const order = inOrder([
      due(1, null),
      due(2, '2027-03-01'),
      due(3, '2027-02-01'),
      due(4, null, 500),
      due(5, '2027-04-01', 100),
    ]).map((loan) => loan.id)
    expect(order).toEqual([4, 5, 3, 2, 1])
  })
})

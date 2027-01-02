import { act, fireEvent, screen, within } from '@testing-library/react'
import { vi } from 'vitest'
import type { Alert, AlertList, SnoozedAlert } from './api/alerts.ts'
import type { SavedEstimates } from './api/bids.ts'
import type { CarDetail } from './api/cars.ts'
import type { DealerLicense } from './api/dealer.ts'
import type { Expense } from './api/expenses.ts'
import type { SavedFile } from './api/files.ts'
import type { LoanDetail, Payment } from './api/loans.ts'
import type { Note } from './api/notes.ts'
import type { Offer } from './api/offers.ts'
import type { Overhead } from './api/overhead.ts'
import type { PaperworkEntry } from './api/paperwork.ts'
import { today } from './format/date.ts'
import { jsonResponse, makeCar, makeInventoryCar, makeResults, makeSaleAt } from './testing.ts'

/** The button of a menu, such as "More" of a car. */
export const findMenu = (menu: string) => screen.findByRole('button', { name: menu })

/** Press an entry of a menu, from the keyboard. Returns the menu's button, which has the focus then. */
export async function choose(menu: string, entry: string): Promise<HTMLElement> {
  const button = await findMenu(menu)
  button.focus()
  fireEvent.click(button)
  const list = within(button.closest<HTMLElement>('.menu') ?? document.body).getByRole('list')
  fireEvent.click(within(list).getByText(entry))
  return button
}

/** What the server keeps. All made up: one car, with one of everything. */
export interface Records {
  car: CarDetail
  expenses: Expense[]
  loan: LoanDetail
  offers: Offer[]
  /** Of the car, newest first. */
  notes: Note[]
  /** What was added with each key, so that the same key never adds a second note. */
  noteKeys: Record<string, Note>
  overhead: Overhead[]
  license: DealerLicense
  estimates: SavedEstimates
  defaults: Omit<SavedEstimates, 'saved' | 'max_bid'>
  paperwork: PaperworkEntry[]
  alerts: AlertList
  moneyTiedUp: number
  /** Of the car. */
  photos: SavedFile[]
  canAddFiles: boolean
  /** What was saved with each key, so that the same key never adds a second file. */
  fileKeys: Record<string, SavedFile>
}

const times = { created_at: '2026-11-01T15:00:00Z', updated_at: '2026-11-01T15:00:00Z' }

const fees = {
  auction_fee_basis_points: 1000,
  auction_fee_fixed_cents: 10000,
  target_profit_cents: 150000,
  target_profit_basis_points: null,
}
const noEstimates = {
  expected_sale_price_cents: null,
  repairs_cents: 0,
  shipping_cents: 0,
  selling_costs_cents: 0,
  other_costs_cents: 0,
}

function makeLoan(car: CarDetail): LoanDetail {
  const loanCar = { ...car }
  return {
    ...times,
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
    cars: [loanCar],
    paid_cents: 50000,
    paid_principal_cents: 40000,
    paid_interest_cents: 10000,
    paid_overpaid_cents: 0,
    balance_cents: 960000,
    payoff_cents: 965000,
    next_due: { date: '2027-01-01', amount_cents: 86500 },
    overdue_cents: 36500,
    progress_basis_points: 400,
    shares: [
      {
        car: loanCar,
        principal_cents: 1000000,
        fees_cents: 0,
        balance_cents: 960000,
        payoff_cents: 965000,
        interest_cents: 15000,
        paid_cents: 50000,
      },
    ],
    payments: [
      {
        id: 7,
        loan_id: 5,
        date: '2026-12-01',
        amount_cents: 50000,
        car_id: null,
        notes: null,
        with_sale: false,
        interest_cents: 10000,
        principal_cents: 40000,
        overpaid_cents: 0,
      },
    ],
  }
}

/** A saved photo, or a PDF when its name says so. */
export const makeFile = (id: number, name: string): SavedFile => {
  const isPdf = name.endsWith('.pdf')
  return {
    id,
    media_type: isPdf ? 'application/pdf' : 'image/jpeg',
    size_bytes: 1258291,
    width: isPdf ? null : 1920,
    height: isPdf ? null : 2560,
    original_name: name,
    created_at: '2026-12-30T15:00:00Z',
  }
}

export function makeRecords(changes: Partial<Records> = {}): Records {
  const car = makeCar({
    stage: 'listed',
    stage_date: '2026-12-01',
    purchase_price_cents: 900000,
    purchase_date: '2026-11-01',
    asking_price_cents: 1200000,
    listed_date: '2026-12-01',
  })
  return {
    car,
    expenses: [
      {
        ...times,
        id: 1,
        car_id: 1,
        date: '2026-11-20',
        category: 'parts',
        description: 'Brake pads',
        vendor: 'AutoZone',
        amount_cents: 4500,
        is_refund: false,
        files: [],
      },
    ],
    loan: makeLoan(car),
    offers: [
      {
        id: 1,
        amount_cents: 1100000,
        date: '2026-12-20',
        buyer_name: 'Sam Rivera',
        phone: null,
        note: null,
        profit_cents: 100000,
        return_basis_points: 1000,
        cash_left_cents: 1100000,
        with_payoff: null,
      },
    ],
    notes: [{ ...times, id: 31, body: 'Two keys' }],
    noteKeys: {},
    overhead: [
      {
        ...times,
        id: 2,
        date: '2026-06-01',
        category: 'tools_equipment',
        description: 'Floor jack',
        vendor: 'Harbor Freight',
        amount_cents: 89900,
        repeat: null,
        end_date: null,
        amount_changes: [],
        amount_now_cents: 89900,
        next_date: null,
        next_amount_cents: null,
      },
    ],
    license: { number: 'VI/1234567', expiry_date: '2027-04-30' },
    estimates: { ...fees, ...noEstimates, repairs_cents: 80000, saved: true, max_bid: null },
    defaults: { ...fees, ...noEstimates },
    paperwork: [
      {
        id: null,
        item: 'title_received',
        name: null,
        belongs: true,
        state: 'missing',
        date: null,
        note: 'At the bank',
      },
    ],
    alerts: { alerts: [], snoozed: [] },
    moneyTiedUp: 640000,
    photos: [],
    canAddFiles: false,
    fileKeys: {},
    ...changes,
  }
}

type Body = Record<string, unknown>

/** What the server answers, after changing its records. Undefined for an address it has not. */
function answer(db: Records, method: string, path: string, body: Body): unknown {
  const [address = ''] = path.split('?')
  const params = new URLSearchParams(path.split('?')[1])
  const change = <T extends { id: number }>(all: T[], id: number, changes: Body = body) => {
    const index = all.findIndex((each) => each.id === id)
    const found = { ...all[index], ...changes } as T
    all[index] = found
    return found
  }
  const total = (all: { amount_cents: number }[]) =>
    all.reduce((sum, { amount_cents: cents }) => sum + cents, 0)
  const loans = { loans: [db.loan], owed_cents: 0, due_this_month_cents: 0, interest_paid_this_year_cents: 0 }
  const file = /^PUT \/api\/(expenses|cars)\/(\d+)\/(?:files|photos)\/([\w-]+)$/.exec(
    `${method} ${address}`,
  )
  if (file) {
    const [, kind, id, key = ''] = file
    const known = db.fileKeys[key]
    if (known) return known
    const expense = db.expenses.find((each) => each.id === Number(id))
    if (kind === 'cars' ? db.car.id !== Number(id) : !expense) return undefined
    const name = String(body.name)
    const added = makeFile(100 + Object.keys(db.fileKeys).length, name)
    db.fileKeys[key] = added
    if (kind === 'cars') db.photos = [...db.photos, added]
    else if (expense) expense.files = [...expense.files, added]
    return added
  }
  const deleted = /^DELETE \/api\/(files|expenses)\/(\d+)$/.exec(`${method} ${address}`)
  if (deleted) {
    const id = Number(deleted[2])
    if (deleted[1] === 'expenses') {
      db.expenses = db.expenses.filter((each) => each.id !== id)
      return null
    }
    const all = [...db.photos, ...db.expenses.flatMap(({ files }) => files)]
    if (!all.some((one) => one.id === id)) return undefined
    db.photos = db.photos.filter((one) => one.id !== id)
    for (const each of db.expenses) each.files = each.files.filter((one) => one.id !== id)
    return null
  }
  const count = { today: today(), first_day: '2025-12-31', count: 1, cars: [] }

  switch (`${method} ${address}`) {
    case 'GET /api/auth/me':
      return { email: 'owner@example.com' }
    case 'GET /api/health':
      return { status: 'ok', database: 'ok' }
    case 'GET /api/summary':
      return {
        year: 2026,
        money_tied_up_cents: db.moneyTiedUp,
        profit_cents: 0,
        cars_sold: 0,
        average_profit_cents: null,
        average_days_held: null,
        in_progress: [db.car],
        recently_sold: [],
        has_cars: true,
      }
    case 'GET /api/alerts':
      return db.alerts
    case 'PUT /api/alerts/snooze': {
      const same = (alert: Alert) => alert.kind === body.kind
      const snoozed = db.alerts.alerts
        .filter(same)
        .map((alert): SnoozedAlert => ({ ...alert, until: body.until as string }))
      db.alerts = {
        alerts: db.alerts.alerts.filter((alert) => !same(alert)),
        snoozed: [...db.alerts.snoozed, ...snoozed],
      }
      return db.alerts
    }
    case 'GET /api/cars':
      return [db.car]
    case 'GET /api/inventory':
      return [makeInventoryCar(db.car)]
    case 'GET /api/cars/1':
      return db.car
    case 'PATCH /api/cars/1':
    case 'PATCH /api/cars/1/sale':
      db.car = { ...db.car, ...body }
      return { ...db.car, moved_payoffs: [], deleted_payoffs: [], kept_payoffs: [] }
    case 'POST /api/cars/1/stage':
      db.car = { ...db.car, ...body, stage_date: body.date as string }
      return db.car
    case 'POST /api/cars/1/sale':
      db.car = { ...db.car, ...body, stage: 'sold' }
      return db.car
    case 'GET /api/cars/1/results':
      return makeResults({
        profit_cents: db.car.stage === 'sold' ? (db.car.sale_price_cents ?? 0) - 1000000 : null,
      })
    case 'GET /api/cars/1/comparison':
      return { saved_estimates: false, groups: [] }
    case 'GET /api/cars/1/sale-at':
      return makeSaleAt(Number(params.get('price_cents')), [100000, 1000, 1100000])
    case 'GET /api/cars/1/payoffs':
      return { date: params.get('date'), payoffs: [], total_cents: 0 }
    case 'GET /api/cars/1/expenses':
      return {
        expenses: db.expenses,
        categories: [{ category: 'parts', total_cents: total(db.expenses) }],
        spent_cents: total(db.expenses),
        refunded_cents: 0,
        total_cents: total(db.expenses),
        can_add_files: db.canAddFiles,
      }
    case 'GET /api/expenses/suggestions':
      return { vendors: [], descriptions: [] }
    case 'POST /api/cars/1/expenses': {
      const added = { ...body, ...times, id: db.expenses.length + 1, car_id: 1, files: [] }
      db.expenses = [added as unknown as Expense, ...db.expenses]
      return added
    }
    case 'PATCH /api/expenses/1':
      return change(db.expenses, 1)
    case 'GET /api/cars/1/offers':
      return { break_even_cents: 1000000, offers: db.offers }
    case 'PUT /api/offers/1':
      return change(db.offers, 1)
    case 'GET /api/cars/1/notes':
      return { time_zone: 'America/New_York', notes: db.notes }
    case 'POST /api/cars/1/notes': {
      const key = body.key as string
      const known = db.noteKeys[key]
      if (known) return known
      const now = new Date().toISOString()
      const added = { id: 32 + db.notes.length, body: body.body as string, created_at: now, updated_at: now }
      db.noteKeys[key] = added
      db.notes = [added, ...db.notes]
      return added
    }
    case 'PUT /api/cars/1/notes/31':
      return change(db.notes, 31, { body: body.body, updated_at: '2026-12-30T15:00:00.123456Z' })
    case 'DELETE /api/cars/1/notes/31':
      db.notes = db.notes.filter(({ id }) => id !== 31)
      return null
    case 'GET /api/cars/1/paperwork':
      return { items: db.paperwork, missing: 1 }
    case 'PUT /api/cars/1/paperwork/title_received':
      db.paperwork = db.paperwork.map((entry) => ({ ...entry, ...body }))
      return { items: db.paperwork, missing: 1 }
    case 'GET /api/cars/1/photos':
      return { photos: db.photos, can_add: db.canAddFiles }
    case 'GET /api/cars/1/bid-estimates':
      return db.estimates
    case 'GET /api/cars/1/bid-estimates/at': {
      const bid = Number(params.get('bid_cents'))
      return { total_cost_cents: bid, profit_cents: (db.estimates.expected_sale_price_cents ?? 0) - bid }
    }
    case 'PUT /api/cars/1/bid-estimates':
      db.estimates = { ...db.estimates, ...body, saved: true }
      return db.estimates
    case 'GET /api/bid-defaults':
      return db.defaults
    case 'PUT /api/bid-defaults':
      db.defaults = { ...db.defaults, ...body }
      return db.defaults
    case 'POST /api/bid-calculation':
      return { max_bid: null, at_bid: null }
    case 'GET /api/comparison/repairs':
      return { average_difference_cents: null, share_basis_points: null, cars: 0 }
    case 'GET /api/loans':
      return loans
    case 'GET /api/loans/5':
      return db.loan
    case 'PATCH /api/loans/5':
      db.loan = { ...db.loan, ...body, shares: db.loan.shares, term_months: Number(body.term_months) }
      return db.loan
    case 'POST /api/loans/5/payments': {
      // What is due is paid.
      const payment = { ...db.loan.payments[0], ...body, id: 8 } as Payment
      db.loan = { ...db.loan, overdue_cents: 0, payments: [payment, ...db.loan.payments] }
      return { ...payment, warning: null }
    }
    case 'PATCH /api/loan-payments/7': {
      const payments = [...db.loan.payments]
      const payment = change(payments, 7)
      db.loan = { ...db.loan, payments }
      return { ...payment, warning: null }
    }
    case 'GET /api/overhead':
      return db.overhead
    case 'PATCH /api/overhead/2':
      return change(db.overhead, 2)
    case 'GET /api/overhead/year': {
      const year = Number(params.get('year') ?? 2026)
      const paid = year === 2026 ? db.overhead : []
      return {
        year,
        total_cents: total(paid),
        months: [],
        categories: [],
        payments: paid.map((cost) => ({ ...cost, overhead_id: cost.id })),
      }
    }
    case 'GET /api/dealer-count':
      return count
    case 'GET /api/dealer-license':
      return db.license
    case 'PUT /api/dealer-license':
      db.license = body as unknown as DealerLicense
      return db.license
    default:
      return undefined
  }
}

const isRead = (method: string, path: string) => method === 'GET' && !path.startsWith('/api/auth')

/**
 * A server in memory in place of fetch. A request reads or changes the records when it is sent, and
 * its answer can be held back, as on a slow connection.
 */
let releaseAll: () => void = () => undefined

/** After a test: no save stays on its way, or the forms of the next test wait for it. */
export async function stopServer() {
  releaseAll()
  await settle()
}

export function startServer(changes: Partial<Records> = {}) {
  const db = makeRecords(changes)
  const sent: { request: string; body: Body }[] = []
  let gate: {
    open: Promise<void>
    release: () => void
    reads: boolean
    writes: boolean
    uploads: boolean
  } | null = null
  /** Gives a request another answer: a Response, or an error for no answer at all. */
  let instead: ((request: string) => Response | Error | undefined) | null = null

  const fetchMock = vi.fn(async (path: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET'
    const request = `${method} ${path}`
    const upload = init.body instanceof Blob
    const body = (
      upload
        ? { name: decodeURIComponent(new Headers(init.headers).get('X-File-Name') ?? '') }
        : typeof init.body === 'string'
          ? JSON.parse(init.body)
          : {}
    ) as Body
    sent.push({ request, body })
    const waits =
      gate !== null &&
      (isRead(method, path)
        ? gate.reads
        : (gate.writes && method !== 'GET') || (gate.uploads && upload))
    const held = waits ? gate?.open : undefined
    const other = instead?.(request)
    // A read sees the records of this moment. A write that is held has not reached them yet.
    const early = isRead(method, path) ? structuredClone(answer(db, method, path, body)) : undefined
    await held
    // Refused, so nothing is saved. After any other answer it is.
    if (other instanceof Response && (other.status === 503 || Math.floor(other.status / 100) === 4))
      return other
    const reply = early ?? structuredClone(answer(db, method, path, body))
    if (other instanceof Error) throw other
    if (other !== undefined) return other
    return reply === undefined ? jsonResponse(404, { detail: 'Not found' }) : jsonResponse(200, reply)
  })
  vi.stubGlobal('fetch', fetchMock)

  return {
    db,
    sent,
    /** From now on answers wait: to reads, to all changes, or only to photos and PDFs. */
    hold(which: { reads?: boolean; writes?: boolean; uploads?: boolean }) {
      let release: () => void = () => undefined
      const open = new Promise<void>((resolve) => {
        release = resolve
      })
      releaseAll = release
      gate = { open, release, reads: false, writes: false, uploads: false, ...which }
    },
    /** The answers that waited arrive, and the next ones do not wait. */
    async release() {
      const opened = gate
      gate = null
      await act(async () => {
        opened?.release()
        await settled()
      })
      await settle()
    },
    answerWith(other: typeof instead) {
      instead = other
    },
    /** Every request sent since the last time this was asked, in order. */
    taken: () => sent.splice(0).map(({ request }) => request),
    bodyOf: (request: string) => sent.filter((each) => each.request === request).at(-1)?.body,
  }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 2))
/** Lets answers arrive and screens render, and what those ask for as well. */
export async function settle() {
  for (let i = 0; i < 5; i++) await act(settled)
}

const MINUTE = 60_000

function showState(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
}

/** Sets the clock, and only that: timers run as always. */
export function setClock(time: string) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(time) })
}

/** The app goes out of view, as when the phone is locked. */
export function leaveApp() {
  act(() => {
    showState('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

export function passMinutes(minutes: number) {
  vi.setSystemTime(Date.now() + minutes * MINUTE)
}

/** The app comes back into view. */
export function returnToApp() {
  act(() => {
    showState('visible')
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

/** Out of view and back again. Needs setClock. */
export function awayFor(minutes: number) {
  leaveApp()
  passMinutes(minutes)
  returnToApp()
}

/** To another site and back to the same page, which the browser kept, as its events say it. */
export function awayInHistoryFor(minutes: number) {
  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    showState('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  passMinutes(minutes)
  act(() => {
    showState('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
}

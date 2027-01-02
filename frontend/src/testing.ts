import { vi } from 'vitest'
import type { CarDetail } from './api/cars.ts'
import type { InventoryCar } from './api/inventory.ts'
import type { Results } from './api/results.ts'
import type { SaleAt } from './api/sales.ts'

export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

type Reply = () => Response | Promise<Response>

/** Every car page asks for its photos. Unless a test says otherwise there are none, and no part. */
const NO_PHOTOS = /^GET \/api\/cars\/\d+\/photos$/
const noPhotos: Reply = () => jsonResponse(200, { photos: [], can_add: false })
/** And for its notes. */
const NO_NOTES = /^GET \/api\/cars\/\d+\/notes$/
const noNotes: Reply = () => jsonResponse(200, { time_zone: 'America/New_York', notes: [] })

/** Replace fetch with canned replies, keyed by "METHOD /path". Change them between steps. */
export function stubApi(replies: Record<string, Reply>) {
  const fetchMock = vi.fn((path: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${path}`
    const reply =
      replies[key] ??
      (NO_PHOTOS.test(key) ? noPhotos : NO_NOTES.test(key) ? noNotes : undefined)
    if (!reply) return Promise.reject(new Error(`No reply set up for ${key}`))
    return Promise.resolve().then(reply)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** The JSON body sent with the request, such as "POST /api/cars". */
export function sentBody(fetchMock: ReturnType<typeof stubApi>, request: string): unknown {
  const [method, path] = request.split(' ')
  const calls = fetchMock.mock.calls.filter(
    ([callPath, init]) => callPath === path && (init?.method ?? 'GET') === method,
  )
  const init = calls.at(-1)?.[1]
  return JSON.parse(init?.body as string)
}

/** A car as the API sends it, in bidding unless fields say otherwise. */
export function makeCar(fields: Partial<CarDetail> = {}): CarDetail {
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
    stage: 'bidding',
    stage_date: '2026-03-02',
    auction_date: null,
    max_bid_cents: 600000,
    pickup_deadline: null,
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

/** A car as the list has it, in bidding and without any figure unless fields say otherwise. */
export function makeInventoryCar(fields: Partial<InventoryCar> = {}): InventoryCar {
  return {
    ...makeCar(),
    total_cost_cents: null,
    days_held: null,
    profit_cents: null,
    profit_kind: null,
    alert: null,
    photo_id: null,
    ...fields,
  }
}

/** The results of a bought car: $9,000 paid and $1,000 of repairs, held 30 days. */
export function makeResults(fields: Partial<Results> = {}): Results {
  return {
    total_cost_cents: 1000000,
    cost_groups: [
      { group: 'purchase', total_cents: 900000 },
      { group: 'auction_fees', total_cents: 0 },
      { group: 'shipping', total_cents: 0 },
      { group: 'repairs', total_cents: 100000 },
      { group: 'selling', total_cents: 0 },
      { group: 'other', total_cents: 0 },
      { group: 'loan', total_cents: 0 },
    ],
    break_even_cents: 1000000,
    days_held: 30,
    profit_cents: null,
    return_basis_points: null,
    money_tied_up_cents: 1000000,
    cash_left_cents: null,
    ...fields,
  }
}

/** The request for what a sale of car 1 would bring, as a key for stubApi. */
export const saleAtRequest = (priceCents: number, date: string, feesCents = 0) =>
  `GET /api/cars/1/sale-at?price_cents=${String(priceCents)}&date=${date}` +
  `&selling_fees_cents=${String(feesCents)}`

/** Profit, return and cash left. */
type Figures = readonly [profit: number, basisPoints: number | null, cashLeft: number]

const saleFigures = ([profit, basisPoints, cashLeft]: Figures) => ({
  profit_cents: profit,
  return_basis_points: basisPoints,
  cash_left_cents: cashLeft,
})

/** What a sale would bring, leaving the loans open and, when something is owed, paying them off. */
export function makeSaleAt(
  priceCents: number,
  figures: Figures,
  payoff?: { cents: number; figures: Figures | null },
): SaleAt {
  return {
    ...saleFigures(figures),
    price_cents: priceCents,
    break_even_cents: priceCents - figures[0],
    loan_payoff_cents: payoff?.cents ?? 0,
    with_payoff: payoff?.figures ? saleFigures(payoff.figures) : null,
  }
}

import type { Stage } from '../domain/stages.ts'
import { getJson, sendJson } from './client.ts'

export type TitleType = 'clean' | 'rebuilt' | 'salvage' | 'other'

export interface StageChange {
  id: number
  stage: Stage
  date: string
}

/** A car as the API sends it. Money is in cents and dates are "2026-12-29". */
export interface Car {
  id: number
  year: number
  make: string
  model: string
  trim: string | null
  vin: string | null
  color: string | null
  mileage: number | null
  body_type: string | null
  title_type: TitleType | null
  auction_source: string | null
  lot_number: string | null
  location: string | null
  /** Stored as typed, so it may not be a web address. */
  link: string | null
  damage_notes: string | null
  notes: string | null
  stage: Stage
  /** When the car moved to its current stage. */
  stage_date: string
  auction_date: string | null
  max_bid_cents: number | null
  /** The last day to pick it up. Undoing a win clears it. */
  pickup_deadline: string | null
  purchase_price_cents: number | null
  purchase_date: string | null
  asking_price_cents: number | null
  listed_date: string | null
  listed_where: string | null
  sale_price_cents: number | null
  sale_date: string | null
  buyer_name: string | null
  lost_sold_for_cents: number | null
  created_at: string
  updated_at: string
}

export interface CarDetail extends Car {
  /** Oldest first. */
  stage_changes: StageChange[]
}

/** What the API takes for a new car or an edit. Whole numbers may be text the API explains. */
export type CarInput = Partial<
  Omit<Car, 'id' | 'year' | 'mileage' | 'stage_date' | 'created_at' | 'updated_at'> & {
    year: number | string
    mileage: number | string | null
  }
>

export interface StageMove {
  stage: Stage
  /** Today when left out. */
  date?: string | null
  purchase_price_cents?: number | null
  asking_price_cents?: number | null
  lost_sold_for_cents?: number | null
}

/** What deleting a car deletes with it. */
export interface Deletion {
  expenses: number
  stage_changes: number
  /** The paperwork items that were touched or added. */
  paperwork_items: number
  /** Its offers, in any stage. */
  offers: number
  /** Its photos, and the files of its expenses. */
  files: number
  /** Why the car cannot be deleted, such as being in a loan, or null when it can. */
  refusal: string | null
}

/** The user's cars, the newest activity first, matching every word of the search. */
export const fetchCars = async (search: string, signal: AbortSignal) =>
  (await getJson(
    search.trim()
      ? `/api/cars?${new URLSearchParams({ q: search.trim() }).toString()}`
      : '/api/cars',
    signal,
  )) as Car[]

export const fetchCar = async (id: string, signal: AbortSignal) =>
  (await getJson(`/api/cars/${id}`, signal)) as CarDetail

export const createCar = async (car: CarInput) =>
  (await sendJson('POST', '/api/cars', car)) as CarDetail

export const updateCar = async (id: number, car: CarInput) =>
  (await sendJson('PATCH', `/api/cars/${String(id)}`, car)) as CarDetail

export const moveCar = async (id: number, move: StageMove) =>
  (await sendJson('POST', `/api/cars/${String(id)}/stage`, move)) as CarDetail

/** Move a car won by mistake back to bidding, clearing its purchase. Not with expenses or a loan. */
export const undoWin = async (id: number) =>
  (await sendJson('DELETE', `/api/cars/${String(id)}/purchase`)) as CarDetail

export const fetchDeletion = async (id: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(id)}/deletion`, signal)) as Deletion

export const deleteCar = async (id: number) => {
  await sendJson('DELETE', `/api/cars/${String(id)}`)
}

import { useState } from 'react'
import type { Car, CarInput, TitleType } from '../api/cars.ts'
import { wholeNumber } from '../domain/cars.ts'

/** What is typed into a car form. Text stays as typed: the API trims it and blank means none. */
export interface CarDraft {
  year: string
  make: string
  model: string
  trim: string
  vin: string
  color: string
  mileage: string
  body_type: string
  title_type: TitleType | null
  auction_source: string
  lot_number: string
  location: string
  link: string
  damage_notes: string
  notes: string
  auction_date: string | null
  max_bid_cents: number | null
  pickup_deadline: string | null
  purchase_price_cents: number | null
  purchase_date: string | null
  asking_price_cents: number | null
  listed_date: string | null
  listed_where: string
  sale_price_cents: number | null
  sale_date: string | null
  lost_sold_for_cents: number | null
}

export const EMPTY_DRAFT: CarDraft = {
  year: '',
  make: '',
  model: '',
  trim: '',
  vin: '',
  color: '',
  mileage: '',
  body_type: '',
  title_type: null,
  auction_source: '',
  lot_number: '',
  location: '',
  link: '',
  damage_notes: '',
  notes: '',
  auction_date: null,
  max_bid_cents: null,
  pickup_deadline: null,
  purchase_price_cents: null,
  purchase_date: null,
  asking_price_cents: null,
  listed_date: null,
  listed_where: '',
  sale_price_cents: null,
  sale_date: null,
  lost_sold_for_cents: null,
}

export function draftOf(car: Car): CarDraft {
  const text = (value: string | null) => value ?? ''
  return {
    ...car,
    year: String(car.year),
    trim: text(car.trim),
    vin: text(car.vin),
    color: text(car.color),
    mileage: car.mileage === null ? '' : String(car.mileage),
    body_type: text(car.body_type),
    auction_source: text(car.auction_source),
    lot_number: text(car.lot_number),
    location: text(car.location),
    link: text(car.link),
    damage_notes: text(car.damage_notes),
    notes: text(car.notes),
    listed_where: text(car.listed_where),
  }
}

/** The draft as the API takes it, with only the fields named. */
export function inputOf(draft: CarDraft, fields: readonly (keyof CarDraft)[]): CarInput {
  const input: Record<string, unknown> = {}
  for (const field of fields) {
    input[field] =
      field === 'year' || field === 'mileage' ? wholeNumber(draft[field]) : draft[field]
  }
  return input
}

/** The fields typed as plain text. */
export type TextKey = {
  [K in keyof CarDraft]: CarDraft[K] extends string ? K : never
}[keyof CarDraft]

export type SetDraft = <K extends keyof CarDraft>(field: K, value: CarDraft[K]) => void

/** The draft, and a function that changes one field of it. */
export function useDraft(initial: CarDraft | (() => CarDraft)): [CarDraft, SetDraft] {
  const [draft, setDraft] = useState(initial)
  const set: SetDraft = (field, value) => {
    setDraft((previous) => ({ ...previous, [field]: value }))
  }
  return [draft, set]
}

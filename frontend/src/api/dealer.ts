import { getJson, sendJson } from './client.ts'

/** A record of a counted car. A date is null until the car has it. Dates are "2026-12-29". */
export interface CountedRecord {
  id: number
  name: string
  purchase_date: string | null
  sale_date: string | null
  /** Whether that date is in the 12 months. */
  purchase_in_period: boolean
  sale_in_period: boolean
}

/** One different car, told apart by VIN. */
export interface CountedCar {
  /** Null for a record without a VIN, which is its own car. */
  vin: string | null
  /** A car sold and bought again has several. The latest date first. */
  records: CountedRecord[]
}

/** The different cars bought or sold in the last 12 months. Only facts, never a verdict. */
export interface DealerCount {
  /** Today in the app's timezone. */
  today: string
  /** The same day a year ago, or February 28 from February 29. It counts, like today. */
  first_day: string
  count: number
  /** The latest date first. */
  cars: CountedCar[]
}

/** Both are null without a license. */
export interface DealerLicense {
  number: string | null
  expiry_date: string | null
}

/** What the API takes. Both are required. The number stays as typed: the API trims it. */
export interface DealerLicenseInput {
  number: string
  expiry_date: string | null
}

export const fetchDealerCount = async (signal: AbortSignal) =>
  (await getJson('/api/dealer-count', signal)) as DealerCount

export const fetchDealerLicense = async (signal: AbortSignal) =>
  (await getJson('/api/dealer-license', signal)) as DealerLicense

/** Saves the license, or replaces the one saved. */
export const saveDealerLicense = async (input: DealerLicenseInput) =>
  (await sendJson('PUT', '/api/dealer-license', input)) as DealerLicense

export const deleteDealerLicense = async () => {
  await sendJson('DELETE', '/api/dealer-license')
}

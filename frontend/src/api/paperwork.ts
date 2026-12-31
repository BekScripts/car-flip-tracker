import { getJson, sendJson } from './client.ts'

/** The items of the checklist, in the order of "Paperwork" in docs/domain.md. */
export type ChecklistItem =
  | 'purchase_bill_of_sale'
  | 'title_received'
  | 'damage_photos'
  | 'parts_receipts'
  | 'rebuilt_inspection'
  | 'rebuilt_title'
  | 'lien_release'
  | 'title_ready'
  | 'sale_bill_of_sale'
  | 'title_signed_over'
  | 'plate_removed'
  | 'notice_of_sale'

export type PaperworkState = 'missing' | 'done' | 'not_needed'

/** An item of the checklist, or one of the owner's own. */
export interface PaperworkEntry {
  /** Only for an own item, to change or delete it. */
  id: number | null
  /** The checklist's key, or null for an own item. */
  item: ChecklistItem | null
  /** The owner's name for an own item, or null for an item of the checklist. */
  name: string | null
  /** False for a touched item that no longer belongs to the car. It never counts as missing. */
  belongs: boolean
  state: PaperworkState
  /** When it was done. Null unless it is done. */
  date: string | null
  note: string | null
}

export interface Paperwork {
  /** The items of the checklist in its order, then the own items as they were added. */
  items: PaperworkEntry[]
  /** The items that belong to the car now and are neither done nor marked as not needed. */
  missing: number
}

/** Replaces the state, the date and the note. Text stays as typed: the API trims it. */
export interface ItemInput {
  state: PaperworkState
  /** Only while done. Today when left out. */
  date?: string | null
  note: string | null
}

export interface OwnItemInput extends ItemInput {
  name: string
}

/** Only for a bought car. */
export const fetchPaperwork = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/paperwork`, signal)) as Paperwork

export const setItem = async (carId: number, item: ChecklistItem, input: ItemInput) =>
  (await sendJson('PUT', `/api/cars/${String(carId)}/paperwork/${item}`, input)) as Paperwork

export const addOwnItem = async (carId: number, input: OwnItemInput) =>
  (await sendJson('POST', `/api/cars/${String(carId)}/paperwork`, input)) as Paperwork

export const updateOwnItem = async (id: number, input: OwnItemInput) =>
  (await sendJson('PUT', `/api/paperwork/${String(id)}`, input)) as Paperwork

export const deleteOwnItem = async (id: number) => {
  await sendJson('DELETE', `/api/paperwork/${String(id)}`)
}

/**
 * Save the entry with this state, date and note, through the request that fits it. An own item
 * keeps its name unless another one is given.
 */
export function saveEntry(
  carId: number,
  entry: PaperworkEntry,
  input: ItemInput,
  name = entry.name,
) {
  if (entry.item !== null) return setItem(carId, entry.item, input)
  // The API sends both for every own item.
  if (entry.id === null || name === null) throw new Error('An own item needs its id and name.')
  return updateOwnItem(entry.id, { ...input, name })
}

/** The entry as it is now, to put it back exactly so. */
export function inputOf({ state, date, note }: PaperworkEntry): ItemInput {
  return state === 'done' ? { state, date, note } : { state, note }
}

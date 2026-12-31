import type { ChecklistItem, PaperworkEntry } from '../api/paperwork.ts'
import { formatDate } from '../format/date.ts'

/**
 * The paperwork checklist, as "Paperwork" in docs/domain.md says. Facts only, never a verdict:
 * nothing here says that a car can or cannot be sold, that something is late or required, or that
 * the paperwork is complete. "Not ticked off" only means that it is not ticked off here.
 */

/** "Shown as" in docs/domain.md. */
export const ITEM_NAMES: Record<ChecklistItem, string> = {
  purchase_bill_of_sale: 'Bill of sale from the auction or seller',
  title_received: 'Title received',
  damage_photos: 'Photos of the damage, before repairs',
  parts_receipts: 'Receipts for major parts',
  rebuilt_inspection: 'Rebuilt inspection passed',
  rebuilt_title: 'Rebuilt title received',
  lien_release: 'Lien released by the lender',
  title_ready: 'Title ready to sign over',
  sale_bill_of_sale: 'Bill of sale to the buyer',
  title_signed_over: 'Title signed over, with price and odometer',
  plate_removed: 'License plate removed',
  notice_of_sale: 'Notice of sale filed (HSMV 82050)',
}

export interface Source {
  label: string
  href: string
}

const OWN_STEP = 'Your own step, not a rule of the state.'
const TL_11 = {
  label: 'FLHSMV procedure TL-11',
  href: 'https://www.flhsmv.gov/pdf/proc/tl/tl-11.pdf',
}
const TL_37 = {
  label: 'FLHSMV procedure TL-37',
  href: 'https://www.flhsmv.gov/pdf/proc/tl/tl-37.pdf',
}
const SELLING = {
  label: 'FLHSMV, Selling a Vehicle',
  href: 'https://www.flhsmv.gov/safety-center/consumer-education/selling-vehicle-florida/',
}
const HSMV_82050 = 'https://www.flhsmv.gov/pdf/forms/82050.pdf'
const SALVAGE = {
  text: 'The rebuilt inspection asks for photos of the whole wrecked car from at least two angles, and original receipts for major parts. The rebuilt title follows it.',
  sources: [TL_37],
}

/** Why each item is on the list, with where it comes from. "Why the items are there". */
export const WHY: Record<ChecklistItem, { text: string; sources: readonly Source[] }> = {
  purchase_bill_of_sale: { text: OWN_STEP, sources: [] },
  title_received: { text: OWN_STEP, sources: [] },
  damage_photos: SALVAGE,
  parts_receipts: SALVAGE,
  rebuilt_inspection: SALVAGE,
  rebuilt_title: SALVAGE,
  lien_release: {
    text: 'FLHSMV says a lien must be satisfied before a private sale.',
    sources: [SELLING],
  },
  title_ready: {
    text: `${OWN_STEP} With an electronic title, seller and buyer go to a service center together, or a paper title is requested first.`,
    sources: [TL_11],
  },
  sale_bill_of_sale: {
    text: 'Form HSMV 82050 can be the bill of sale, signed by both.',
    sources: [{ label: 'Form HSMV 82050', href: HSMV_82050 }],
  },
  title_signed_over: {
    text: 'The seller fills in the price, signs, and hands over the title at the sale. The rule about the price does not apply to a transfer by a licensed dealer. For most cars both also sign the odometer reading.',
    sources: [TL_11],
  },
  plate_removed: { text: 'The plate stays with the seller.', sources: [SELLING] },
  notice_of_sale: {
    text: 'The seller files it within 30 days of the sale. This does not apply to a sale to or by a licensed dealer.',
    sources: [
      {
        label: 'Section 319.22(2)(b)',
        href: 'https://www.flsenate.gov/Laws/Statutes/2026/319.22',
      },
      { label: 'form HSMV 82050', href: HSMV_82050 },
    ],
  },
}

/** Under the reason of every item of the checklist. */
export const CHECKED_NOTE = 'Checked on December 30, 2026. This is information, not legal advice.'

export const NOT_BELONGING = 'Does not belong to this car now'

/** What the item is called on the screen. */
export function nameOf({ item, name }: Pick<PaperworkEntry, 'item' | 'name'>): string {
  return item === null ? (name ?? '') : ITEM_NAMES[item]
}

/** The state in words: "Not ticked off", "Done Dec 28, 2026" or "Not needed". */
export function stateWords({ state, date }: Pick<PaperworkEntry, 'state' | 'date'>): string {
  if (state === 'done') return date === null ? 'Done' : `Done ${formatDate(date)}`
  return state === 'missing' ? 'Not ticked off' : 'Not needed'
}

/** How many are not ticked off, as the API counts them. */
export function missingSentence(missing: number): string {
  if (missing === 0) return 'Everything on this list is ticked off or marked as not needed.'
  return `${String(missing)} not ticked off`
}

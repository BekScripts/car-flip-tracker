/** The overhead categories in docs/domain.md, in its order. */
export const OVERHEAD_CATEGORIES = {
  license_bond: 'License and bond',
  insurance: 'Insurance',
  rent_lot: 'Rent and lot',
  tools_equipment: 'Tools and equipment',
  advertising: 'Advertising',
  software: 'Software',
  fuel_travel: 'Fuel and travel',
  phone_internet: 'Phone and internet',
  accounting_legal: 'Accounting and legal',
  lost_bids: 'Lost bids',
  other: 'Other',
} as const

export type OverheadCategory = keyof typeof OVERHEAD_CATEGORIES

export const REPEATS = { monthly: 'Every month', yearly: 'Every year' } as const

export type Repeat = keyof typeof REPEATS

export const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const

/** The description, or the category when there is none. */
export function overheadName(overhead: {
  description: string | null
  category: OverheadCategory
}): string {
  return overhead.description ?? OVERHEAD_CATEGORIES[overhead.category]
}

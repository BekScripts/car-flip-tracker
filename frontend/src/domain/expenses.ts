/** The expense categories in docs/domain.md, in its order. */
export const EXPENSE_CATEGORIES = {
  auction_fees: 'Auction fees',
  shipping: 'Shipping',
  parts: 'Parts',
  labor: 'Labor',
  body_paint: 'Body and paint',
  tires: 'Tires',
  detailing: 'Detailing',
  inspection_title: 'Inspection and title',
  storage: 'Storage',
  fuel: 'Fuel',
  insurance: 'Insurance',
  advertising: 'Advertising',
  selling_fees: 'Selling fees',
  other: 'Other',
} as const

export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES

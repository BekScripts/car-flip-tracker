import { formatHundredths, parseHundredths } from './hundredths.ts'

/** Read typed dollars, such as "1,250.50", "$1250" or "-$3", as cents. Null when unreadable. */
export function parseMoney(text: string): number | null {
  return parseHundredths(text.trim().replace(/^([-−]?)\s*\$\s*/, '$1'))
}

/** The true minus sign, which screen readers say as "minus". Typed text may use either. */
export const MINUS = '\u2212'

/** 125050 is "$1,250.50" and -300 is "−$3.00". */
export function formatMoney(cents: number): string {
  return `${cents < 0 ? MINUS : ''}$${formatHundredths(cents)}`
}

/** Like formatMoney, with a plus sign on a profit, so color is never the only difference. */
export function formatProfit(cents: number): string {
  return `${cents > 0 ? '+' : ''}${formatMoney(cents)}`
}

/** Whole dollars without the cents, such as a bid: 654500 is "$6,545". Cents are kept if any. */
export function formatDollars(cents: number): string {
  return formatMoney(cents).replace(/\.00$/, '')
}

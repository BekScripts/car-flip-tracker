import { formatHundredths, parseHundredths } from './hundredths.ts'

/** The true minus sign, which screen readers say as "minus". Typed text may use either. */
export const MINUS = '\u2212'

/**
 * Invisible, it keeps a line from breaking between the minus and the "$" after it, which browsers
 * otherwise allow, so a loss never reads as a plain amount on the next line.
 */
const WORD_JOINER = '\u2060'

/**
 * Read typed dollars, such as "1,250.50", "$1250" or "-$3", as cents. Null when unreadable. An
 * amount copied from the app, with its word joiner, is read too.
 */
export function parseMoney(text: string): number | null {
  const typed = text.replaceAll(WORD_JOINER, '').trim()
  return parseHundredths(typed.replace(/^([-−]?)\s*\$\s*/, '$1'))
}

/** 125050 is "$1,250.50" and -300 is "−$3.00", with the minus kept on the line of the amount. */
export function formatMoney(cents: number): string {
  return `${cents < 0 ? MINUS + WORD_JOINER : ''}$${formatHundredths(cents)}`
}

/** Like formatMoney, with a plus sign on a profit, so color is never the only difference. */
export function formatProfit(cents: number): string {
  return `${cents > 0 ? '+' : ''}${formatMoney(cents)}`
}

/** Whole dollars without the cents, such as a bid: 654500 is "$6,545". Cents are kept if any. */
export function formatDollars(cents: number): string {
  return formatMoney(cents).replace(/\.00$/, '')
}

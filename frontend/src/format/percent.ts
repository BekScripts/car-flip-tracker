import { formatHundredths, parseHundredths } from './hundredths.ts'
import { MINUS } from './money.ts'

/** Read a typed percentage, such as "7.25" or "7.25%", as basis points. Null when unreadable. */
export function parsePercent(text: string): number | null {
  return parseHundredths(text.trim().replace(/\s*%$/, ''))
}

/** 725 is "7.25%", 750 is "7.5%", 700 is "7%" and -350 is "−3.5%". */
export function formatPercent(basisPoints: number): string {
  return `${basisPoints < 0 ? MINUS : ''}${formatHundredths(basisPoints).replace(/\.?0+$/, '')}%`
}

// Money is stored in cents and percentages in basis points: both are whole hundredths of what
// people type. These two functions work on the digits themselves, so no float is ever involved.

/**
 * Turn "1,250.50" into 125050. Returns null for anything that is not clearly a number with at
 * most two decimals. "12,50" is refused too, because reading it as 1,250 would be a costly guess.
 */
export function parseHundredths(text: string): number | null {
  const match = /^([-−]?)(\d+|\d{1,3}(?:,\d{3})+)?(?:\.(\d{0,2}))?$/.exec(text)
  if (!match) return null
  const [, sign, whole = '', decimals = ''] = match
  if (whole === '' && decimals === '') return null
  const value = Number(whole.replaceAll(',', '') + decimals.padEnd(2, '0'))
  if (!Number.isSafeInteger(value)) return null
  return sign && value !== 0 ? -value : value
}

/** Turn 125050 into "1,250.50", without a sign. */
export function formatHundredths(value: number): string {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Not a whole number: ${String(value)}`)
  const digits = Math.abs(value)
  const rest = digits % 100
  const whole = (digits - rest) / 100
  return `${whole.toLocaleString('en-US')}.${String(rest).padStart(2, '0')}`
}

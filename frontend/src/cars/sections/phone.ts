// At least 7 digits, with the usual spaces, dots, dashes and brackets between them.
const NUMBER = /\+?[\s(]*\d(?:[\s().\-\u2010-\u2015]*\d){6,}/

/**
 * The link that calls a phone number typed in any way: "(305) 555-0100 ext. 4" is
 * "tel:3055550100". Null when there is no whole number in it, so nothing wrong is called.
 */
export function callLink(phone: string): string | null {
  const number = NUMBER.exec(phone)?.[0]
  return number === undefined ? null : `tel:${number.replace(/[^\d+]/g, '')}`
}

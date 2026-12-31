import type { Place } from './uploads.ts'

/** "1 receipt", "3 receipts". */
export const countOf = (count: number, [one, many]: Place['words']) =>
  `${String(count)} ${count === 1 ? one : many}`

/** "1 of 3 receipts was not added", or "2 receipts were not added" when none was. */
export function notAdded(failed: number, total: number, words: Place['words']): string {
  const what = failed < total ? `${String(failed)} of ${countOf(total, words)}` : countOf(failed, words)
  return `${what} ${failed === 1 ? 'was' : 'were'} not added`
}

// Read and shown as UTC, so a date without a time never moves to the day before.
const formatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

/** "2026-12-29", as the API sends it, is "Dec 29, 2026". */
export function formatDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`Not a date: ${date}`)
  return formatter.format(new Date(`${date}T00:00:00Z`))
}

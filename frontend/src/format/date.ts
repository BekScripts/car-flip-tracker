// Read and shown as UTC, so a date without a time never moves to the day before.
const formatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

/** "2026-12-29", as the API sends it, is "Dec 29, 2026". */
export function formatDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`Not a date: ${date}`)
  return formatter.format(new Date(`${date}T00:00:00Z`))
}

/** Today on this device, as "2026-12-29". */
export function today(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Whole days from one "2026-12-29" date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** 0 is "less than a day", 1 is "1 day" and 12 is "12 days". */
export function formatDays(days: number): string {
  if (days < 1) return 'less than a day'
  return days === 1 ? '1 day' : `${String(days)} days`
}

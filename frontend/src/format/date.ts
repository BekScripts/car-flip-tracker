// Read and shown as UTC, so a date without a time never moves to the day before.
const formatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

/** "2026-12-29", as the API sends it, as midnight UTC. */
function parseDate(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError(`Not a date: ${date}`)
  return new Date(`${date}T00:00:00Z`)
}

/** "2026-12-29", as the API sends it, is "Dec 29, 2026". */
export function formatDate(date: string): string {
  return formatter.format(parseDate(date))
}

const withWeekday = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

/** "2026-12-30" is "Wednesday, Dec 30, 2026". */
export function formatDayDate(date: string): string {
  return withWeekday.format(parseDate(date))
}

const withoutYear = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

/**
 * "2027-01-04" is "Jan 4", and "Jan 4, 2027" when it is more than 180 days before or after today.
 * For where there is little room. The whole date is then somewhere near it.
 */
export function formatShortDate(date: string, today: string): string {
  const far = Math.abs(daysBetween(today, date)) > 180
  return far ? formatDate(date) : withoutYear.format(parseDate(date))
}

const onThisDevice = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' })

/** The day of a time that the API sends, such as "2026-12-30T01:00:00Z", on this device. */
export function formatDayOf(time: string): string {
  return onThisDevice.format(new Date(time))
}

/** A time that the API sends, in a time zone such as "America/New_York": "Dec 29, 2026, 8:00 PM". */
export function formatMoment(time: string, timeZone: string): string {
  const moment = new Date(time)
  const show = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { ...options, timeZone }).format(moment)
  // Apart, because Safari writes "at" between the two.
  return `${show({ dateStyle: 'medium' })}, ${show({ timeStyle: 'short' })}`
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

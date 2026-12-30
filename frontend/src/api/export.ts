/** A file of one year for the accountant. */
export type YearFile = 'cars' | 'overhead' | 'transactions'

/** A CSV download. The API picks this year in the app's timezone when the year is null. */
export const yearFileUrl = (file: YearFile, year: number | null) =>
  year === null ? `/api/export/${file}.csv` : `/api/export/${file}.csv?year=${String(year)}`

/** All of the user's data as JSON, without the password or anything else about logging in. */
export const ALL_DATA_URL = '/api/export/data.json'

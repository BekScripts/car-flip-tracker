import { useState } from 'react'
import { useLoad } from '../api/data.ts'
import { fetchDealerCount, fetchDealerLicense } from '../api/dealer.ts'
import { ALL_DATA_URL, yearFileUrl, type YearFile } from '../api/export.ts'
import { fetchOverheadYear } from '../api/overhead.ts'
import { useTryingAgain } from '../components/focus.ts'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { ErrorState, LoadingState } from '../components/States.tsx'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { YearPicker } from './YearPicker.tsx'
import './business.css'

/** The business as a whole, beyond single cars. */
export default function BusinessPage() {
  const overhead = useLoad('overhead year null', (signal) => fetchOverheadYear(null, signal))
  const count = useLoad('dealer count', fetchDealerCount)
  const license = useLoad('dealer license', fetchDealerLicense)
  const expiry = license.data?.expiry_date ?? null
  // In the place of an error while it tries again, as the rows look the same meanwhile.
  const overheadAgain = useTryingAgain(overhead)
  const countAgain = useTryingAgain(count)
  const licenseAgain = useTryingAgain(license)
  return (
    <div className="business">
      <PageHeader title="Business" />
      <List>
        <ListRow
          to="/business/reports"
          title="Reports"
          subtitle="Profit, costs and bids of a year or all time, by month, car, make and auction source"
        />
        <ListRow
          to="/business/overhead"
          title="Overhead"
          subtitle="Insurance, rent, tools and other costs not tied to one car"
          value={overhead.data && formatMoney(overhead.data.total_cents)}
          note={overhead.data && String(overhead.data.year)}
        />
        {/* Facts only: the same row whatever the count, and the expiry date only as a date. */}
        <ListRow
          to="/business/car-count"
          title={expiry === null ? 'Car count' : 'Dealer license'}
          subtitle={
            expiry === null ? 'Different cars bought or sold in the last 12 months' : 'Expiry date'
          }
          value={
            count.data &&
            license.data &&
            (expiry === null ? String(count.data.count) : formatDate(expiry))
          }
        />
      </List>
      {/* The row still opens the overhead, which tries again by itself. */}
      {overheadAgain && <LoadingState />}
      {overhead.error !== null && (
        <ErrorState
          title="Could not load this year’s overhead"
          message={overhead.error}
          onRetry={overhead.reload}
        />
      )}
      {/* The same: the row still opens the car count, which loads both again. */}
      {(countAgain || licenseAgain) && <LoadingState />}
      {(count.error !== null || license.error !== null) && (
        <ErrorState
          title={dealerErrorTitle(count.error !== null, license.error !== null)}
          message={count.error ?? license.error ?? ''}
          onRetry={() => {
            if (count.error !== null) count.reload()
            if (license.error !== null) license.reload()
          }}
        />
      )}
      <Downloads thisYear={overhead.data?.year ?? null} />
    </div>
  )
}

function dealerErrorTitle(countFailed: boolean, licenseFailed: boolean): string {
  if (countFailed && licenseFailed) return 'Could not load the car count or the dealer license'
  return countFailed ? 'Could not load the car count' : 'Could not load the dealer license'
}

const YEAR_FILES: readonly { file: YearFile; name: string; says: string }[] = [
  { file: 'cars', name: 'Cars sold', says: 'Each car sold, with its sale price, costs and profit' },
  { file: 'overhead', name: 'Overhead', says: 'Each payment not tied to one car, up to today' },
  { file: 'transactions', name: 'Transactions', says: 'Every amount paid or received' },
]

/** The files for the accountant of a year, and all data. */
function Downloads({ thisYear }: { thisYear: number | null }) {
  // Null is this year in the app's timezone, which the API knows.
  const [year, setYear] = useState<number | null>(null)
  // The links always send the year shown, so a page left open over New Year downloads the year it
  // says. Only when the overhead did not load, and no year is shown, the API picks this year.
  const shownYear = year ?? thisYear
  const suffix = shownYear === null ? '' : ` ${String(shownYear)}`
  return (
    <section className="section" aria-labelledby="downloads-title">
      <h2 id="downloads-title">Downloads</h2>
      {shownYear !== null && (
        <YearPicker shown={shownYear} thisYear={thisYear} onChange={setYear} />
      )}
      <List>
        {YEAR_FILES.map(({ file, name, says }) => (
          <DownloadRow
            key={file}
            name={`${name}${suffix}`}
            says={says}
            href={yearFileUrl(file, shownYear)}
          />
        ))}
      </List>
      <p className="sheet-note">
        CSV files for the accountant. They open in Excel, Numbers and Google Sheets.
      </p>
      {/* Not of a year, so apart from the files above. */}
      <List>
        <DownloadRow
          name="All data"
          says={
            'Everything you entered, as JSON, to keep a copy or take it elsewhere. Without your' +
            ' password.'
          }
          href={ALL_DATA_URL}
        />
      </List>
    </section>
  )
}

/** What is in a file, and a plain link to it, so that phones download it like any other. */
function DownloadRow({ name, says, href }: { name: string; says: string; href: string }) {
  return (
    <ListRow
      title={name}
      subtitle={says}
      value={
        <a
          className="button button--secondary"
          href={href}
          download
          aria-label={`Download ${name}`}
        >
          Download
        </a>
      }
    />
  )
}

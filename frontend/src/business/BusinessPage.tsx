import { useState } from 'react'
import { useLoad } from '../api/data.ts'
import { ALL_DATA_URL, yearFileUrl, type YearFile } from '../api/export.ts'
import { fetchOverheadYear } from '../api/overhead.ts'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { ErrorState } from '../components/States.tsx'
import { formatMoney } from '../format/money.ts'
import { YearPicker } from './YearPicker.tsx'
import './business.css'

/** The business as a whole, beyond single cars. */
export default function BusinessPage() {
  const overhead = useLoad('overhead year null', (signal) => fetchOverheadYear(null, signal))
  return (
    <div className="business">
      <PageHeader title="Business" />
      <List>
        <ListRow
          to="/business/overhead"
          title="Overhead"
          subtitle="Insurance, rent, tools and other costs not tied to one car"
          value={overhead.data && formatMoney(overhead.data.total_cents)}
          note={overhead.data && String(overhead.data.year)}
        />
      </List>
      {/* The row still opens the overhead, which tries again by itself. */}
      {overhead.error !== null && (
        <ErrorState
          title="Could not load this year’s overhead"
          message={overhead.error}
          onRetry={overhead.reload}
        />
      )}
      <Downloads thisYear={overhead.data?.year ?? null} />
    </div>
  )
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

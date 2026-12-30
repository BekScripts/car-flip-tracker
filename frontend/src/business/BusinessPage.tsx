import { useState, type ReactNode } from 'react'
import { useLoad } from '../api/data.ts'
import { ALL_DATA_URL, yearFileUrl } from '../api/export.ts'
import { fetchOverheadYear } from '../api/overhead.ts'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { formatMoney } from '../format/money.ts'
import './business.css'

/** The business as a whole, beyond single cars. */
export default function BusinessPage() {
  const overhead = useLoad('overhead year null', (signal) => fetchOverheadYear(null, signal))
  return (
    <>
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
      <Downloads thisYear={overhead.data?.year ?? null} />
    </>
  )
}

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
        <div className="year-switch" role="group" aria-label="Year">
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setYear(shownYear - 1)
            }}
          >
            ‹ {shownYear - 1}
          </button>
          <strong aria-current="true">{shownYear}</strong>
          {thisYear !== null && shownYear < thisYear && (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setYear(shownYear + 1 === thisYear ? null : shownYear + 1)
              }}
            >
              {shownYear + 1} ›
            </button>
          )}
        </div>
      )}
      <Download href={yearFileUrl('cars', shownYear)}>Cars sold{suffix}</Download>
      <Download href={yearFileUrl('overhead', shownYear)}>Overhead{suffix}</Download>
      <Download href={yearFileUrl('transactions', shownYear)}>Transactions{suffix}</Download>
      <p className="sheet-note">
        CSV files for the accountant. They open in Excel, Numbers and Google Sheets.
      </p>
      <Download href={ALL_DATA_URL}>All data</Download>
      <p className="sheet-note">
        Everything you entered, as JSON, to keep a copy or take it elsewhere. Without your
        password.
      </p>
    </section>
  )
}

/** A plain link, so that phones download the file like any other. */
function Download({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="button button--secondary" href={href} download>
      {children}
    </a>
  )
}

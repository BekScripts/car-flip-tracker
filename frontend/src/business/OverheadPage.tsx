import { useState, type ReactNode } from 'react'
import { useLoad } from '../api/data.ts'
import {
  fetchOverhead,
  fetchOverheadYear,
  type Overhead,
  type OverheadYear,
} from '../api/overhead.ts'
import { Bars } from '../components/Bars.tsx'
import { Button } from '../components/Button.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Stat } from '../components/Stat.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { MONTHS, OVERHEAD_CATEGORIES, overheadName, REPEATS } from '../domain/overhead.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { OverheadSheet } from './OverheadSheet.tsx'
import './business.css'

/** Costs not tied to one car: what was paid in a year, by category and month, and what repeats. */
export default function OverheadPage() {
  // Null is this year in the app's timezone, which the API knows.
  const [year, setYear] = useState<number | null>(null)
  const [thisYear, setThisYear] = useState<number | null>(null)
  const paid = useLoad(`overhead year ${String(year)}`, (signal) => fetchOverheadYear(year, signal))
  const all = useLoad('overhead', fetchOverhead)
  const [open, setOpen] = useState<Overhead | 'new' | null>(null)
  if (year === null && paid.data && thisYear !== paid.data.year) setThisYear(paid.data.year)

  const shownYear = year ?? thisYear
  const edit = (id: number) => {
    const found = all.data?.find((overhead) => overhead.id === id)
    if (found) setOpen(found)
  }

  return (
    <>
      <PageHeader
        title="Overhead"
        back={{ to: '/business', label: 'Business' }}
        action={
          <Button
            onClick={() => {
              setOpen('new')
            }}
          >
            Add
          </Button>
        }
      />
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
      <LoadedState result={paid}>
        {(data) => (
          <YearTotals data={data} onEdit={edit}>
            <LoadedState result={all}>
              {(list) => (
                <>
                  <Upcoming list={list} onEdit={setOpen} />
                  <Repeating list={list} onEdit={setOpen} />
                </>
              )}
            </LoadedState>
          </YearTotals>
        )}
      </LoadedState>
      {open && (
        <OverheadSheet
          overhead={open === 'new' ? undefined : open}
          onClose={() => {
            setOpen(null)
          }}
        />
      )}
    </>
  )
}

/** The totals, then the children, then every payment of the year. */
function YearTotals({
  data,
  onEdit,
  children,
}: {
  data: OverheadYear
  onEdit: (id: number) => void
  children: ReactNode
}) {
  const year = String(data.year)
  return (
    <>
      <Stat
        label={`Overhead ${year}`}
        value={formatMoney(data.total_cents)}
        note="Paid up to today. Later dates of repeating costs count once they come."
      />
      {data.categories.length > 0 && (
        <section className="section" aria-labelledby="by-category-title">
          <h2 id="by-category-title">By category</h2>
          <Bars
            bars={data.categories.map(({ category, total_cents: cents }) => ({
              label: OVERHEAD_CATEGORIES[category],
              value: cents,
              text: formatMoney(cents),
            }))}
          />
        </section>
      )}
      {data.total_cents > 0 && (
        <section className="section" aria-labelledby="by-month-title">
          <h2 id="by-month-title">By month</h2>
          <Bars
            bars={data.months.map(({ month, total_cents: cents }) => ({
              label: MONTHS[month - 1] ?? String(month),
              value: cents,
              text: formatMoney(cents),
            }))}
          />
        </section>
      )}
      {children}
      <section className="section" aria-labelledby="paid-title">
        <h2 id="paid-title">Paid in {year}</h2>
        {data.payments.length === 0 ? (
          <EmptyState title="Nothing paid this year">
            Add insurance, rent, tools and anything else the business pays for that is not for
            one car.
          </EmptyState>
        ) : (
          <List>
            {data.payments.map((payment) => (
              <ListRow
                key={`${String(payment.overhead_id)} ${payment.date}`}
                onClick={() => {
                  onEdit(payment.overhead_id)
                }}
                title={overheadName(payment)}
                subtitle={[
                  payment.description === null ? null : OVERHEAD_CATEGORIES[payment.category],
                  payment.vendor,
                  formatDate(payment.date),
                  payment.repeat && REPEATS[payment.repeat],
                ]
                  .filter(Boolean)
                  .join(' · ')}
                value={formatMoney(payment.amount_cents)}
              />
            ))}
          </List>
        )}
      </section>
    </>
  )
}

/** Costs paid once on a date after today. They count from that date, but can be fixed now. */
function Upcoming({ list, onEdit }: { list: Overhead[]; onEdit: (overhead: Overhead) => void }) {
  const upcoming = list
    .filter((overhead) => overhead.repeat === null && overhead.next_date !== null)
    .sort((a, b) => a.date.localeCompare(b.date))
  if (upcoming.length === 0) return null
  return (
    <section className="section" aria-labelledby="upcoming-title">
      <h2 id="upcoming-title">Upcoming</h2>
      <p className="account">Not counted until their date.</p>
      <List>
        {upcoming.map((overhead) => (
          <ListRow
            key={overhead.id}
            onClick={() => {
              onEdit(overhead)
            }}
            title={overheadName(overhead)}
            subtitle={[
              overhead.description === null ? null : OVERHEAD_CATEGORIES[overhead.category],
              `on ${formatDate(overhead.date)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
            value={formatMoney(overhead.amount_cents)}
          />
        ))}
      </List>
    </section>
  )
}

/** Every repeating cost, with when it is paid next and how much, or when it ended. */
function Repeating({ list, onEdit }: { list: Overhead[]; onEdit: (overhead: Overhead) => void }) {
  const repeating = list.filter((overhead) => overhead.repeat !== null)
  if (repeating.length === 0) return null
  return (
    <section className="section" aria-labelledby="repeating-title">
      <h2 id="repeating-title">Repeating</h2>
      <List>
        {repeating.map((overhead) => (
          <ListRow
            key={overhead.id}
            onClick={() => {
              onEdit(overhead)
            }}
            title={overheadName(overhead)}
            subtitle={[
              overhead.repeat && REPEATS[overhead.repeat],
              overhead.next_date === null
                ? `ended ${formatDate(overhead.end_date ?? overhead.date)}`
                : `next ${formatDate(overhead.next_date)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
            // The amount of that next payment, which an amount change may have made new.
            value={formatMoney(overhead.next_amount_cents ?? overhead.amount_now_cents)}
          />
        ))}
      </List>
    </section>
  )
}

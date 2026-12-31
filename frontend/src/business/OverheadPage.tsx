import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLoad } from '../api/data.ts'
import {
  fetchOverhead,
  fetchOverheadYear,
  type Overhead,
  type OverheadPayment,
  type OverheadYear,
} from '../api/overhead.ts'
import { Button } from '../components/Button.tsx'
import { Day, Details } from '../components/Details.tsx'
import { focusLost, focusOn } from '../components/focus.ts'
import { Ledger, LedgerRow } from '../components/Ledger.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Figure } from '../components/Stat.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { MONTHS, OVERHEAD_CATEGORIES, overheadName, REPEATS } from '../domain/overhead.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { OverheadSheet } from './OverheadSheet.tsx'
import { YearPicker } from './YearPicker.tsx'
import './business.css'

/** How many payments of the year show before "Show all". */
const FIRST_PAYMENTS = 10

/**
 * Costs not tied to one car: what was paid in a year, by category and month, and what repeats.
 * One order for every width: the year, its total, categories and months, then what is to come,
 * what repeats and what was paid. From 900px those last three are the right column, by CSS only,
 * so turning a phone keeps an open sheet, what was typed and the focus.
 */
export default function OverheadPage() {
  // Null is this year in the app's timezone, which the API knows.
  const [year, setYear] = useState<number | null>(null)
  const [thisYear, setThisYear] = useState<number | null>(null)
  const paid = useLoad(`overhead year ${String(year)}`, (signal) => fetchOverheadYear(year, signal))
  const all = useLoad('overhead', fetchOverhead)
  const [open, setOpen] = useState<Overhead | 'new' | null>(null)
  if (year === null && paid.data && thisYear !== paid.data.year) setThisYear(paid.data.year)
  const addId = useId()
  const opener = useReturnFocus(open !== null, paid.loading || all.loading, addId)

  const shownYear = year ?? thisYear
  const openSheet = (overhead: Overhead | 'new') => {
    opener.remember()
    setOpen(overhead)
  }
  // Null while the costs have not loaded: then a payment cannot open.
  const costs = all.data
  const edit =
    costs &&
    ((id: number) => {
      const found = costs.find((overhead) => overhead.id === id)
      if (found) openSheet(found)
    })

  return (
    <div className="overhead">
      <PageHeader
        title="Overhead"
        back={{ to: '/business', label: 'Business' }}
        action={
          <Button
            id={addId}
            icon="plus"
            onClick={() => {
              openSheet('new')
            }}
          >
            Add
          </Button>
        }
      />
      {shownYear !== null && (
        <YearPicker shown={shownYear} thisYear={thisYear} onChange={setYear} />
      )}
      <LoadedState result={paid}>
        {(data) => (
          <div className="overhead__columns">
            <div className="overhead__column">
              <YearTotals data={data} />
            </div>
            <div className="overhead__column">
              <LoadedState result={all}>
                {(list) => (
                  <>
                    <Upcoming list={list} onEdit={openSheet} />
                    <Repeating list={list} onEdit={openSheet} />
                  </>
                )}
              </LoadedState>
              {/* Another year starts with the first payments again. */}
              <Paid key={data.year} data={data} onEdit={edit} />
            </div>
          </div>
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
    </div>
  )
}

/**
 * The sheet gives the focus back to the row that opened it. When saving or deleting took that row
 * away, the focus goes to Add once the page has loaded again, instead of to the top of the page.
 */
function useReturnFocus(sheetOpen: boolean, loading: boolean, addId: string) {
  const opener = useRef<{ element: HTMLElement; opened: boolean } | null>(null)
  useEffect(() => {
    const from = opener.current
    if (from === null) return
    if (sheetOpen) from.opened = true
    // An effect of the render before the sheet opened can run after the row was pressed, so only
    // let go of the row once its sheet was open and closed again.
    if (sheetOpen || loading || !from.opened) return
    opener.current = null
    if (focusLost() && !focusOn(from.element)) focusOn(document.getElementById(addId))
  })
  return {
    remember() {
      const focused = document.activeElement
      opener.current =
        focused instanceof HTMLElement && focused !== document.body
          ? { element: focused, opened: false }
          : null
    },
  }
}

/** The year's total, then by category and by month. */
function YearTotals({ data }: { data: OverheadYear }) {
  const year = String(data.year)
  return (
    <>
      <Figure
        label={`Overhead ${year}`}
        cents={data.total_cents}
        note="Paid up to today. Later dates of repeating costs count once they come."
      />
      {data.categories.length > 0 && (
        <section className="section" aria-labelledby="by-category-title">
          <h2 id="by-category-title">By category</h2>
          <Ledger total={{ label: 'Total', value: formatMoney(data.total_cents) }}>
            {data.categories.map(({ category, total_cents: cents }) => (
              <LedgerRow key={category} label={OVERHEAD_CATEGORIES[category]}>
                {formatMoney(cents)}
              </LedgerRow>
            ))}
          </Ledger>
        </section>
      )}
      {data.total_cents > 0 && (
        <section className="section" aria-labelledby="by-month-title">
          <h2 id="by-month-title">By month</h2>
          {/* Two columns where they fit, January to June on the left. */}
          <div className="months">
            <dl>
              {data.months.map(({ month, total_cents: cents }) => (
                <div key={month} className="months__month">
                  <dt>{MONTHS[month - 1] ?? String(month)}</dt>
                  <dd>{formatMoney(cents)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )}
    </>
  )
}

/**
 * Every payment of the year, the latest first: the first ten, then the rest on request. The rest
 * stays open while the page loads again after a save.
 */
function Paid({ data, onEdit }: { data: OverheadYear; onEdit?: (id: number) => void }) {
  const [all, setAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const shown = all ? data.payments : data.payments.slice(0, FIRST_PAYMENTS)
  const hidden = data.payments.length - shown.length

  function showAll() {
    flushSync(() => {
      setAll(true)
    })
    // The keyboard goes on from the first payment that was hidden. A payment that cannot open is
    // not a button, so it takes the focus only from here.
    const row = list.current?.querySelectorAll<HTMLElement>('li > .list-row')[FIRST_PAYMENTS]
    if (row && !row.matches('button')) row.tabIndex = -1
    row?.focus()
  }

  return (
    <section className="section" aria-labelledby="paid-title">
      <h2 id="paid-title">Paid in {String(data.year)}</h2>
      {data.payments.length === 0 ? (
        <EmptyState title="Nothing paid this year">
          Add insurance, rent, tools and anything else the business pays for that is not for one
          car.
        </EmptyState>
      ) : (
        <div ref={list}>
          <List>
            {shown.map((payment) => (
              <PaymentRow
                key={`${String(payment.overhead_id)} ${payment.date}`}
                payment={payment}
                onEdit={onEdit}
              />
            ))}
          </List>
        </div>
      )}
      {hidden > 0 && (
        <Button variant="quiet" onClick={showAll}>
          Show all {data.payments.length} payments
        </Button>
      )}
    </section>
  )
}

function PaymentRow({
  payment,
  onEdit,
}: {
  payment: OverheadPayment
  onEdit?: (id: number) => void
}) {
  const content = {
    title: overheadName(payment),
    subtitle: (
      <Details
        parts={[
          payment.description === null ? null : OVERHEAD_CATEGORIES[payment.category],
          payment.vendor,
          <Day>{formatDate(payment.date)}</Day>,
          payment.repeat && REPEATS[payment.repeat],
        ]}
      />
    ),
    value: formatMoney(payment.amount_cents),
  }
  // Only a button once it can open, so pressing it never does nothing.
  if (!onEdit) return <ListRow {...content} />
  return (
    <ListRow
      {...content}
      onClick={() => {
        onEdit(payment.overhead_id)
      }}
    />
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
            subtitle={
              <Details
                parts={[
                  overhead.description === null ? null : OVERHEAD_CATEGORIES[overhead.category],
                  <Day>on {formatDate(overhead.date)}</Day>,
                ]}
              />
            }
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
            subtitle={
              <Details
                parts={[
                  overhead.repeat && REPEATS[overhead.repeat],
                  <Day>
                    {overhead.next_date === null
                      ? `ended ${formatDate(overhead.end_date ?? overhead.date)}`
                      : `next ${formatDate(overhead.next_date)}`}
                  </Day>,
                ]}
              />
            }
            // The amount of that next payment, which an amount change may have made new.
            value={formatMoney(overhead.next_amount_cents ?? overhead.amount_now_cents)}
          />
        ))}
      </List>
    </section>
  )
}

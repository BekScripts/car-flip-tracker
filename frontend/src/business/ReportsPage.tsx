import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useSearchParams } from 'wouter'
import { useLoad } from '../api/data.ts'
import {
  fetchReport,
  type Report,
  type ReportCar,
  type ReportGroup,
  type ReportPeriod,
  type ReportSpan,
} from '../api/reports.ts'
import { Button } from '../components/Button.tsx'
import { focusOn, useTryingAgain } from '../components/focus.ts'
import { Ledger, LedgerRow } from '../components/Ledger.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Profit } from '../components/Profit.tsx'
import { Stat, StatGroup } from '../components/Stat.tsx'
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx'
import { ZeroBars } from '../components/ZeroBars.tsx'
import { MONTHS } from '../domain/overhead.ts'
import { COST_GROUPS, returnBasisPoints } from '../domain/results.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney, formatProfit } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import '../components/Form.css'
import './reports.css'

/** How many cars show before "Show all". */
const FIRST_CARS = 10

/** A figure that the API leaves empty, such as an average without cars. Never 0. */
const EMPTY = '—'

/**
 * Which cars make money and which do not, for a year or all time. Every figure is the API's: only
 * the length of a bar and a cost's share of the total cost are worked out here.
 */
export default function ReportsPage() {
  // In the address, so going back from a car keeps the period.
  const [params, setParams] = useSearchParams()
  const asked = periodIn(params)
  // The same for every period, so they stay while another one loads.
  const [years, setYears] = useState<number[] | null>(null)
  // A year that is not one to choose from is only known to be wrong once the years have loaded.
  const wrong =
    asked === undefined || (typeof asked === 'number' && years !== null && !years.includes(asked))
  const period = wrong ? null : asked
  const report = useLoad(`report ${String(period)}`, (signal) => fetchReport(period, signal))
  const again = useTryingAgain(report)
  const { data } = report
  // Before anything is drawn, so the figures of a wrong year never show.
  if (data && data.years !== years) setYears(data.years)

  // The address says the period that is shown.
  useEffect(() => {
    if (wrong) setParams({}, { replace: true })
  }, [wrong, setParams])

  // Null while this year is not known yet.
  const shown = period ?? data?.year ?? null
  let body: ReactNode
  if (report.error !== null) {
    // Without the figures that loaded before, which may be out of date.
    body = (
      <ErrorState
        title="Could not load the report"
        message={report.error}
        onRetry={report.reload}
      />
    )
  } else if (data === undefined || again) {
    body = <LoadingState />
  } else {
    // Another period starts with the first cars again.
    body = <Figures key={String(data.year)} report={data} />
  }

  return (
    <div className="reports">
      <PageHeader title="Reports" back={{ to: '/business', label: 'Business' }} />
      {years !== null && shown !== null && (
        <PeriodField
          years={years}
          shown={shown}
          onChange={(chosen) => {
            setParams(chosen === 'all' ? { all_time: 'true' } : { year: chosen }, {
              replace: true,
            })
          }}
        />
      )}
      <div className="reports__body">{body}</div>
    </div>
  )
}

/** The period in the address. Null is this year, and undefined is one that cannot be read. */
function periodIn(params: URLSearchParams): ReportPeriod | undefined {
  const year = params.get('year')
  const allTime = params.get('all_time')
  if (year === null && allTime === null) return null
  if (year === null) return allTime === 'true' ? 'all' : undefined
  // The API takes years from 1900.
  if (allTime !== null || !/^\d{4}$/.test(year) || Number(year) < 1900) return undefined
  return Number(year)
}

/** All time, then the years, the latest first. A list, so that any number of years fits. */
function PeriodField({
  years,
  shown,
  onChange,
}: {
  years: readonly number[]
  shown: number | 'all'
  onChange: (chosen: string) => void
}) {
  const id = useId()
  return (
    <div className="field reports__period">
      <label htmlFor={id}>Period</label>
      <select
        id={id}
        value={String(shown)}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      >
        <option value="all">All time</option>
        {[...years].reverse().map((year) => (
          <option key={year} value={String(year)}>
            {year}
          </option>
        ))}
      </select>
    </div>
  )
}

/**
 * One order for every width: the totals and the time, then the cars, the groups, the costs and the
 * bids. From 900px those last ones are the right column, by CSS only.
 */
function Figures({ report }: { report: Report }) {
  const { totals, periods, bids, year } = report
  const hasCars = totals.cars_sold > 0
  const hasBids = bids.won + bids.lost > 0
  const hasTime = periods.some((span) => span.cars_sold > 0 || span.overhead_cents !== 0)
  const when = year === null ? 'yet' : `in ${String(year)}`
  return (
    <div className="reports__columns">
      <div className="reports__column">
        <Totals report={report} />
        {hasTime && <OverTime periods={periods} byYear={year === null} />}
      </div>
      <div className="reports__column">
        {hasCars && (
          <>
            <Cars cars={report.cars} />
            <Groups id="makes" title="By make" groups={report.makes} unnamed="No make" />
            <Groups
              id="sources"
              title="By auction source"
              groups={report.auction_sources}
              unnamed="No auction source"
            />
            <Costs report={report} />
          </>
        )}
        {!hasCars && (hasTime || hasBids) && <EmptyState title={`No cars sold ${when}`} />}
        {!hasCars && !hasTime && !hasBids && (
          <EmptyState title={`Nothing recorded ${when}`}>
            Cars show here once they are sold, overhead once it is paid, and bids once they are won
            or lost.
          </EmptyState>
        )}
        {(hasCars || hasTime || hasBids) && <Bids bids={bids} />}
      </div>
    </div>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="section" aria-labelledby={`report-${id}`}>
      <h2 id={`report-${id}`}>{title}</h2>
      {children}
    </section>
  )
}

/** The business profit as the one large figure, what it is made up of, and the other totals. */
function Totals({ report: { totals, year } }: { report: Report }) {
  const profit = totals.business_profit_cents
  const text = formatProfit(profit)
  const point = text.lastIndexOf('.')
  let color = ''
  if (profit !== 0) color = profit > 0 ? ' profit--gain' : ' profit--loss'
  return (
    <>
      <dl className="figure">
        <dt>
          {profit < 0 ? 'Business loss' : 'Business profit'}
          {year === null ? ', all time' : ` ${String(year)}`}
        </dt>
        <dd className={`figure__value${color}`}>
          {text.slice(0, point)}
          <span className="figure__cents">{text.slice(point)}</span>
        </dd>
      </dl>
      <Ledger>
        <LedgerRow label={totals.profit_cents < 0 ? 'Loss on cars sold' : 'Profit on cars sold'}>
          <span className="ledger__amount">
            <Profit cents={totals.profit_cents} />
          </span>
        </LedgerRow>
        <LedgerRow label="Minus overhead">
          <span className="ledger__amount">{formatMoney(totals.overhead_cents)}</span>
        </LedgerRow>
      </Ledger>
      <p className="account">
        Overhead counts up to today. A sold car with an open loan counts today’s loan cost.
      </p>
      <StatGroup>
        <Stat label="Revenue" value={formatMoney(totals.revenue_cents)} />
        <Stat label="Total cost" value={formatMoney(totals.total_cost_cents)} />
        <Stat label="Cars sold" value={totals.cars_sold} />
        <Stat label="Average profit" value={profitOrEmpty(totals.average_profit_cents)} />
        <Stat label="Return" value={percentOrEmpty(totals.return_basis_points)} />
        <Stat label="Average days held" value={totals.average_days_held ?? EMPTY} />
      </StatGroup>
    </>
  )
}

const profitOrEmpty = (cents: number | null) => (cents === null ? EMPTY : <Profit cents={cents} />)

const percentOrEmpty = (points: number | null) => (points === null ? EMPTY : formatPercent(points))

const carCount = (count: number) => `${String(count)} ${count === 1 ? 'car' : 'cars'}`

/** Facts that wrap between them, never inside one. */
function Facts({ facts }: { facts: readonly { name: string; fact: ReactNode }[] }) {
  return (
    <span className="report-facts">
      {facts.map(({ name, fact }) => (
        <span key={name}>{fact} </span>
      ))}
    </span>
  )
}

/** Each month, or each year, with its business profit as a bar and every amount as text. */
function OverTime({ periods, byYear }: { periods: readonly ReportSpan[]; byYear: boolean }) {
  return (
    <Section id="time" title={byYear ? 'Business profit by year' : 'Business profit by month'}>
      <ZeroBars
        bars={periods.map((span) => ({
          label: span.month === null ? String(span.year) : (MONTHS[span.month - 1] ?? ''),
          value: span.business_profit_cents,
          text: (
            <Profit cents={span.business_profit_cents} word={span.business_profit_cents !== 0} />
          ),
          details: <SpanDetails span={span} />,
        }))}
      />
    </Section>
  )
}

function SpanDetails({ span }: { span: ReportSpan }) {
  if (span.cars_sold === 0 && span.overhead_cents === 0) return 'No cars sold, no overhead'
  return (
    <Facts
      facts={[
        { name: 'cars', fact: `${carCount(span.cars_sold)} sold` },
        {
          name: 'profit',
          fact: `${span.profit_cents < 0 ? 'Loss' : 'Profit'} on cars ${formatProfit(span.profit_cents)}`,
        },
        { name: 'overhead', fact: `Overhead ${formatMoney(span.overhead_cents)}` },
      ]}
    />
  )
}

/** Each car sold, the best profit first as the API sends them: the first ten, then all. */
function Cars({ cars }: { cars: readonly ReportCar[] }) {
  const [all, setAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const shown = all ? cars : cars.slice(0, FIRST_CARS)

  function showAll() {
    flushSync(() => {
      setAll(true)
    })
    // The button is gone, so the keyboard goes on from the first car that was hidden.
    focusOn(list.current?.querySelectorAll<HTMLElement>('li > .list-row')[FIRST_CARS])
  }

  return (
    <Section id="cars" title="Cars, best profit first">
      <div ref={list}>
        <List>
          {shown.map((car) => (
            <ListRow
              key={car.id}
              to={`/cars/${String(car.id)}`}
              title={car.name}
              subtitle={
                <Facts
                  facts={[
                    { name: 'sold', fact: `Sold ${formatDate(car.sale_date)}` },
                    { name: 'return', fact: `Return ${percentOrEmpty(car.return_basis_points)}` },
                  ]}
                />
              }
              valueLabel={car.profit_cents < 0 ? 'Loss' : 'Profit'}
              value={<Profit cents={car.profit_cents} />}
            />
          ))}
        </List>
      </div>
      {shown.length < cars.length && (
        <Button variant="quiet" onClick={showAll}>
          Show all {cars.length} cars
        </Button>
      )}
    </Section>
  )
}

/** The cars sold by make or auction source, always with how many cars a figure is from. */
function Groups({
  id,
  title,
  groups,
  unnamed,
}: {
  id: string
  title: string
  groups: readonly ReportGroup[]
  unnamed: string
}) {
  return (
    <Section id={id} title={title}>
      <List>
        {groups.map((group) => (
          // The API never sends two groups with the same name.
          <li key={group.name} className="report-group">
            <span className="report-group__name">{group.name === '' ? unnamed : group.name}</span>{' '}
            <span className="report-group__result">
              <Profit cents={group.profit_cents} word />
            </span>{' '}
            <Facts
              facts={[
                { name: 'cars', fact: `${carCount(group.cars_sold)} sold` },
                {
                  name: 'average',
                  fact: <>Average profit {profitText(group.average_profit_cents)}</>,
                },
                { name: 'return', fact: `Return ${percentOrEmpty(group.return_basis_points)}` },
                {
                  name: 'days',
                  fact: `Average days held ${String(group.average_days_held ?? EMPTY)}`,
                },
              ]}
            />
          </li>
        ))}
      </List>
    </Section>
  )
}

const profitText = (cents: number | null) => (cents === null ? EMPTY : formatProfit(cents))

/** Each cost group with its share of the total cost. */
function Costs({ report: { cost_groups: groups, totals } }: { report: Report }) {
  const total = totals.total_cost_cents
  return (
    <Section id="costs" title="Where the money goes">
      <Ledger
        total={{
          label: 'Total cost',
          value: <span className="ledger__amount">{formatMoney(total)}</span>,
        }}
      >
        {groups.map(({ group, total_cents: cents }) => {
          const share = shareOfCost(cents, total)
          return (
            <LedgerRow key={group} label={COST_GROUPS[group]}>
              <span className="ledger__amount">{formatMoney(cents)}</span>
              {share !== null && (
                <>
                  {' '}
                  <span className="report-under">{share}</span>
                </>
              )}
            </LedgerRow>
          )
        })}
      </Ledger>
    </Section>
  )
}

/** A group below 0, from refunds, has no share. Neither has any without a total to share. */
function shareOfCost(cents: number, total: number): string | null {
  if (cents < 0 || total <= 0) return null
  const points = returnBasisPoints(cents, total)
  if (points === null) return null
  // A small cost is never shown as none of it.
  return points === 0 && cents > 0 ? 'under 0.01%' : formatPercent(points)
}

/** Won and lost bids, and what lost cars went for against the maximum bid. */
function Bids({ bids }: { bids: Report['bids'] }) {
  const above = bids.average_above_max_bid_cents
  return (
    <Section id="bids" title="Bids">
      <Ledger>
        <LedgerRow label="Won">{bids.won}</LedgerRow>
        <LedgerRow label="Lost">{bids.lost}</LedgerRow>
        <LedgerRow label="Win rate">{percentOrEmpty(bids.win_rate_basis_points)}</LedgerRow>
        <LedgerRow label="Lost cars went for, on average">
          {above === null ? EMPTY : <AgainstMaxBid cents={above} />}{' '}
          <span className="report-under">
            {bids.above_max_bid_cars === 0
              ? 'No lost car with a final price and a maximum bid'
              : `From ${carCount(bids.above_max_bid_cars)} with a final price and a maximum bid`}
          </span>
        </LedgerRow>
      </Ledger>
    </Section>
  )
}

function AgainstMaxBid({ cents }: { cents: number }) {
  if (cents === 0) return 'Exactly your maximum bid'
  return (
    <>
      <span className="ledger__amount">{formatMoney(Math.abs(cents))}</span>{' '}
      {cents > 0 ? 'above' : 'below'} your maximum bid
    </>
  )
}

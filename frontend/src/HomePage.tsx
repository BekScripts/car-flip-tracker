import { useLoad, type Loaded } from './api/data.ts'
import { fetchLoans, type LoanList } from './api/loans.ts'
import { fetchSummary, type Summary } from './api/summary.ts'
import { CarRow } from './cars/CarRow.tsx'
import { AlertRow } from './components/AlertRow.tsx'
import { ButtonLink } from './components/Button.tsx'
import { Day } from './components/Details.tsx'
import { List, ListRow } from './components/List.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { Profit } from './components/Profit.tsx'
import { StageBadge } from './components/StageBadge.tsx'
import { Figure, Stat, StatGroup } from './components/Stat.tsx'
import { EmptyState, ErrorState, LoadedState, LoadingState } from './components/States.tsx'
import { carName } from './domain/cars.ts'
import { carNames, inOrder } from './domain/loans.ts'
import { WORKING_STAGES } from './domain/stages.ts'
import { formatDate, formatDayDate, today } from './format/date.ts'
import { formatMoney } from './format/money.ts'
import { useMediaQuery } from './useMediaQuery.ts'
import './HomePage.css'

/** Where Home takes two columns, and Add car and Bid calculator move up beside the title. */
const DESK = '(min-width: 56.25rem)'

/** The stages of a car in progress, each counted under the money tied up. */
const IN_PROGRESS_STAGES = ['bidding', ...WORKING_STAGES] as const

/**
 * What needs attention, then the owner's money, then the cars being worked on. The loans load on
 * their own, so a failure there never hides the rest, and is never mistaken for nothing overdue.
 */
export default function HomePage() {
  const summary = useLoad('summary', fetchSummary)
  const loans = useLoad('loans', fetchLoans)
  // Drawn in one place at a time, so the keyboard meets them where they are seen.
  const desk = useMediaQuery(DESK)
  const hasCars = summary.data?.has_cars === true
  return (
    <div className="home">
      <div className="home__head">
        <PageHeader title="Home" action={desk && hasCars ? <Actions /> : undefined} />
        <p className="home__date">{formatDayDate(today())}</p>
      </div>
      <LoadedState result={summary}>
        {(data) =>
          data.has_cars ? (
            <Overview
              summary={data}
              // Beside the summary's own error, a message about the loans would only add noise.
              loans={summary.error === null ? loans : null}
              actions={!desk}
            />
          ) : (
            <EmptyState
              title="No cars yet"
              action={
                <div className="home-start">
                  <ButtonLink to="/cars/new" icon="plus">
                    Add your first car
                  </ButtonLink>
                  <ButtonLink to="/bid" variant="secondary" icon="gavel">
                    Work out a bid first
                  </ButtonLink>
                </div>
              }
            >
              Add a car you are bidding on, or one you already have. The money tied up in your cars
              and your profit will show up here.
            </EmptyState>
          )
        }
      </LoadedState>
    </div>
  )
}

function Actions() {
  return (
    <div className="home-actions">
      <ButtonLink to="/cars/new" icon="plus">
        Add car
      </ButtonLink>
      <ButtonLink to="/bid" variant="secondary" icon="gavel">
        Bid calculator
      </ButtonLink>
    </div>
  )
}

/** On a phone one column in this order. From 900px the year and the sales move to the right. */
function Overview({
  summary,
  loans,
  actions,
}: {
  summary: Summary
  loans: Loaded<LoanList> | null
  actions: boolean
}) {
  return (
    <div className="home__columns">
      <div className="home__column">
        {loans && <NeedsAttention loans={loans} />}
        <MoneyTiedUp cars={summary.in_progress} cents={summary.money_tied_up_cents} />
        {actions && <Actions />}
        <InProgress cars={summary.in_progress} />
      </div>
      <div className="home__column">
        <TheYear summary={summary} />
        <RecentlySold sold={summary.recently_sold} />
      </div>
    </div>
  )
}

/**
 * Each overdue loan. The amount is for the whole loan, so it is labelled with the lender and all
 * its cars. While the loans load or after they fail, it says so: silence would read as none.
 */
function NeedsAttention({ loans }: { loans: Loaded<LoanList> }) {
  if (loans.loading) return <LoadingState label="Checking for overdue payments…" />
  if (loans.error !== null) {
    return (
      <div className="section">
        <ErrorState
          title="Could not check for overdue payments"
          message={loans.error}
          onRetry={loans.reload}
        />
      </div>
    )
  }
  const overdue = inOrder(loans.data?.loans ?? []).filter((loan) => loan.overdue_cents > 0)
  if (overdue.length === 0) return null
  return (
    <section className="section" aria-labelledby="attention-title">
      <h2 id="attention-title">Needs attention</h2>
      {overdue.map((loan) => (
        <AlertRow
          key={loan.id}
          to={`/loans/${String(loan.id)}`}
          title="Overdue loan payment"
          detail={`${loan.lender} · ${carNames(loan.cars)}`}
          amount={formatMoney(loan.overdue_cents)}
        />
      ))}
    </section>
  )
}

/** The one large figure, with the cars in each stage under it. */
function MoneyTiedUp({ cars, cents }: { cars: Summary['in_progress']; cents: number }) {
  const unsold = cars.filter((car) => car.stage !== 'bidding').length
  return (
    <div className="home-money">
      <Figure
        label="Money tied up"
        cents={cents}
        note={
          unsold > 0
            ? `Your own cash in ${String(unsold)} unsold ${unsold === 1 ? 'car' : 'cars'}`
            : undefined
        }
      />
      <ul className="home-stages" aria-label="Cars by stage" role="list">
        {IN_PROGRESS_STAGES.map((stage) => (
          <li key={stage}>
            <span className="home-stages__count">
              {cars.filter((car) => car.stage === stage).length}
            </span>{' '}
            <StageBadge stage={stage} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The cars not sold or lost, in the order the API gives. */
function InProgress({ cars }: { cars: Summary['in_progress'] }) {
  const now = today()
  return (
    <section className="section" aria-labelledby="in-progress-title">
      <div className="home-section-head">
        <h2 id="in-progress-title">In progress</h2>
        <ButtonLink to="/cars" variant="quiet">
          All cars
        </ButtonLink>
      </div>
      {cars.length === 0 ? (
        <EmptyState title="No cars in progress" />
      ) : (
        <List>
          {cars.map((car) => (
            <CarRow key={car.id} car={car} today={now} />
          ))}
        </List>
      )}
    </section>
  )
}

function TheYear({ summary }: { summary: Summary }) {
  const none = 'None yet'
  return (
    <section className="section" aria-labelledby="year-title">
      <h2 id="year-title">{String(summary.year)} so far</h2>
      <StatGroup>
        <Stat label="Profit" value={<Profit cents={summary.profit_cents} />} />
        <Stat label="Cars sold" value={summary.cars_sold} />
        <Stat
          label="Average profit per car"
          value={
            summary.average_profit_cents === null ? (
              none
            ) : (
              <Profit cents={summary.average_profit_cents} />
            )
          }
        />
        <Stat label="Average days held" value={summary.average_days_held ?? none} />
      </StatGroup>
    </section>
  )
}

function RecentlySold({ sold }: { sold: Summary['recently_sold'] }) {
  if (sold.length === 0) return null
  return (
    <section className="section" aria-labelledby="recently-sold-title">
      <h2 id="recently-sold-title">Recently sold</h2>
      <List>
        {sold.map(({ car, profit_cents: profit }) => (
          <ListRow
            key={car.id}
            to={`/cars/${String(car.id)}`}
            title={carName(car)}
            subtitle={
              car.sale_date && (
                <>
                  Sold <Day>{formatDate(car.sale_date)}</Day>
                </>
              )
            }
            valueLabel={profit < 0 ? 'Loss' : 'Profit'}
            value={<Profit cents={profit} />}
          />
        ))}
      </List>
    </section>
  )
}

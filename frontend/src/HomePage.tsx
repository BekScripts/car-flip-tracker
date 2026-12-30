import { useLoad } from './api/data.ts'
import { fetchSummary, type Summary } from './api/summary.ts'
import { CarRow } from './cars/CarRow.tsx'
import { ButtonLink } from './components/Button.tsx'
import { List, ListRow } from './components/List.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { Profit } from './components/Profit.tsx'
import { Stat, StatGroup } from './components/Stat.tsx'
import { EmptyState, LoadedState } from './components/States.tsx'
import { carName } from './domain/cars.ts'
import { STAGES, type Stage } from './domain/stages.ts'
import { formatDate, today } from './format/date.ts'
import { formatMoney } from './format/money.ts'
import './HomePage.css'

/** How the business is doing, in one look. */
export default function HomePage() {
  const summary = useLoad('summary', fetchSummary)
  return (
    <>
      <PageHeader
        title="Home"
        action={summary.data?.has_cars && <ButtonLink to="/cars/new">Add car</ButtonLink>}
      />
      <LoadedState result={summary}>
        {(data) =>
          data.has_cars ? (
            <Overview summary={data} />
          ) : (
            <EmptyState
              title="No cars yet"
              action={<ButtonLink to="/cars/new">Add your first car</ButtonLink>}
            >
              Add a car you are bidding on, or one you already have. The money tied up in your cars
              and your profit will show up here.
            </EmptyState>
          )
        }
      </LoadedState>
    </>
  )
}

function Overview({ summary }: { summary: Summary }) {
  const year = String(summary.year)
  const none = 'None yet'
  return (
    <>
      <StatGroup>
        <Stat label="Money tied up" value={formatMoney(summary.money_tied_up_cents)} />
        <Stat label={`Profit ${year}`} value={<Profit cents={summary.profit_cents} />} />
        <Stat label={`Cars sold ${year}`} value={summary.cars_sold} />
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
      <InProgress cars={summary.in_progress} />
      <RecentlySold sold={summary.recently_sold} />
    </>
  )
}

/** The cars not sold or lost, under a heading per stage. */
function InProgress({ cars }: { cars: Summary['in_progress'] }) {
  const byStage = new Map<Stage, Summary['in_progress']>()
  for (const car of cars) byStage.set(car.stage, [...(byStage.get(car.stage) ?? []), car])
  const now = today()
  return (
    <section className="section" aria-labelledby="in-progress-title">
      <h2 id="in-progress-title">In progress</h2>
      {cars.length === 0 && <EmptyState title="No cars in progress" />}
      {[...byStage].map(([stage, group]) => (
        <section key={stage} className="home-stage" aria-labelledby={`home-stage-${stage}`}>
          <h3 id={`home-stage-${stage}`}>
            {STAGES[stage]} <span className="count">{group.length}</span>
          </h3>
          <List>
            {group.map((car) => (
              <CarRow key={car.id} car={car} today={now} />
            ))}
          </List>
        </section>
      ))}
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
            subtitle={car.sale_date && `Sold ${formatDate(car.sale_date)}`}
            value={<Profit cents={profit} />}
          />
        ))}
      </List>
    </section>
  )
}

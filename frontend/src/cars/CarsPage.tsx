import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'wouter'
import { fetchCars, type Car } from '../api/cars.ts'
import { useLoad } from '../api/data.ts'
import { ButtonLink } from '../components/Button.tsx'
import { Icon } from '../components/Icon.tsx'
import { List } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { carName, carTiming, keyPrice } from '../domain/cars.ts'
import { nextStep, STAGES, WORKING_STAGES, type Stage } from '../domain/stages.ts'
import { today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { useDebounced } from '../useDebounced.ts'
import { useMediaQuery } from '../useMediaQuery.ts'
import '../components/Form.css'
import { CarRow } from './CarRow.tsx'
import './cars.css'

const ALL_STAGES = Object.keys(STAGES) as Stage[]
const SEARCH_DELAY_MS = 300

/** Where the rows become a table, and Bid calculator moves up beside Add car. */
const DESK = '(min-width: 56.25rem)'

/** The two groups of the list, each in stage order. */
const GROUPS: readonly { id: string; title: string; stages: readonly Stage[] }[] = [
  { id: 'in-progress', title: 'In progress', stages: ['bidding', ...WORKING_STAGES] },
  { id: 'done', title: 'Sold and lost', stages: ['sold', 'lost'] },
]

interface Group {
  id: string
  title: string
  cars: Car[]
}

export default function CarsPage() {
  // In the address, so going back to the list keeps the filter and the search.
  const [params, setParams] = useSearchParams()
  const stageParam = params.get('stage')
  const stage = ALL_STAGES.find((known) => known === stageParam) ?? null
  const [search, setSearch] = useState(params.get('q') ?? '')
  const query = useDebounced(search.trim(), SEARCH_DELAY_MS)
  // Each control is drawn in one place at a time, so the keyboard meets it where it is seen.
  const desk = useMediaQuery(DESK)

  useEffect(() => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (query) next.set('q', query)
        else next.delete('q')
        return next
      },
      { replace: true },
    )
  }, [query, setParams])

  const cars = useLoad(`cars ${query}`, (signal) => fetchCars(query, signal))
  // Keep showing the last list while a new search loads, instead of a spinner on every key.
  const [shown, setShown] = useState<Car[]>()
  if (cars.data !== undefined && cars.data !== shown) setShown(cars.data)
  const list = cars.data ?? shown
  const searching = query !== ''

  function chooseStage(chosen: Stage | null) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (chosen) next.set('stage', chosen)
        else next.delete('stage')
        return next
      },
      { replace: true },
    )
  }

  const bid = (variant: 'secondary' | 'quiet') => (
    <ButtonLink to="/bid" variant={variant} icon="gavel">
      Bid calculator
    </ButtonLink>
  )

  // The search field keeps its place in the page at every width, so crossing 900px keeps the focus.
  return (
    <div className="cars">
      <PageHeader
        title="Cars"
        action={
          <div className="cars-actions">
            <ButtonLink to="/cars/new" icon="plus">
              Add car
            </ButtonLink>
            {desk && bid('secondary')}
          </div>
        }
      />
      <div className="cars-toolbar">
        <div className="field cars-search">
          <label htmlFor="car-search" className="visually-hidden">
            Search cars
          </label>
          <div className="cars-search__box">
            <Icon name="search" />
            <input
              id="car-search"
              type="search"
              placeholder="Search year, make, model, VIN or lot"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
              }}
              autoComplete="off"
              enterKeyHint="search"
            />
          </div>
        </div>
        {list !== undefined && (list.length > 0 || searching) && (
          <StageFilter cars={list} stage={stage} onStage={chooseStage} />
        )}
        {!desk && bid('quiet')}
      </div>
      <LoadedState result={{ ...cars, data: list }}>
        {(loaded) => <CarGroups cars={loaded} stage={stage} searching={searching} desk={desk} />}
      </LoadedState>
    </div>
  )
}

/** All first, then the stages that have cars and the chosen one. Choosing it again shows all. */
function StageFilter({
  cars,
  stage,
  onStage,
}: {
  cars: Car[]
  stage: Stage | null
  onStage: (stage: Stage | null) => void
}) {
  const count = (s: Stage) => cars.filter((car) => car.stage === s).length
  return (
    <div className="stage-filter" role="group" aria-label="Show stage">
      <FilterChip
        label="All"
        count={cars.length}
        pressed={stage === null}
        onClick={() => {
          onStage(null)
        }}
      />
      {ALL_STAGES.filter((s) => count(s) > 0 || s === stage).map((s) => (
        <FilterChip
          key={s}
          label={<StageBadge stage={s} />}
          count={count(s)}
          pressed={stage === s}
          onClick={() => {
            onStage(stage === s ? null : s)
          }}
        />
      ))}
    </div>
  )
}

function FilterChip({
  label,
  count,
  pressed,
  onClick,
}: {
  label: ReactNode
  count: number
  pressed: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="chip"
      aria-pressed={pressed}
      onClick={onClick}
      // A browser leaves a filter half out of the row when the keyboard reaches it, cutting its
      // ring. Not for a tap or a click: the row would move away from under the finger, and the
      // press would end on another filter and do nothing.
      onFocus={(event) => {
        if (event.currentTarget.matches(':focus-visible')) {
          event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }}
    >
      {label} <span className="count">{count}</span>
    </button>
  )
}

function CarGroups({
  cars,
  stage,
  searching,
  desk,
}: {
  cars: Car[]
  stage: Stage | null
  searching: boolean
  desk: boolean
}) {
  if (cars.length === 0 && !searching) {
    return (
      <EmptyState
        title="No cars yet"
        action={<ButtonLink to="/cars/new">Add your first car</ButtonLink>}
      >
        Add a car you are bidding on, or one you already have.
      </EmptyState>
    )
  }

  // In stage order, and within a stage in the order the API gives.
  const groups: Group[] = GROUPS.map(({ id, title, stages }) => ({
    id,
    title,
    cars: stages
      .filter((s) => stage === null || s === stage)
      .flatMap((s) => cars.filter((car) => car.stage === s)),
  })).filter((group) => group.cars.length > 0)
  const now = today()

  if (groups.length === 0) {
    return <EmptyState title={searching ? 'No cars match your search' : 'No cars in this stage'} />
  }
  if (desk) return <CarTable groups={groups} today={now} />
  return groups.map((group) => (
    <section key={group.id} className="section" aria-labelledby={`cars-group-${group.id}`}>
      <h2 id={`cars-group-${group.id}`}>
        {group.title} <span className="count">{group.cars.length}</span>
      </h2>
      <List>
        {group.cars.map((car) => (
          <CarRow key={car.id} car={car} today={now} />
        ))}
      </List>
    </section>
  ))
}

const COLUMNS = [
  { id: 'car', label: 'Car' },
  { id: 'stage', label: 'Stage' },
  { id: 'timing', label: 'Timing', number: true },
  { id: 'amount', label: 'Amount', number: true },
  { id: 'next', label: 'Next step' },
] as const

/**
 * Both groups in one table. Each cell names its column, its group and its car in `headers`, so a
 * screen reader says them. The car's name is the only link: the next step is done on the car page.
 */
function CarTable({ groups, today: now }: { groups: Group[]; today: string }) {
  const col = (id: (typeof COLUMNS)[number]['id']) => `cars-col-${id}`
  return (
    <table className="cars-table">
      <thead>
        <tr>
          {COLUMNS.map((column) => (
            <th
              key={column.id}
              id={col(column.id)}
              scope="col"
              className={'number' in column ? 'cars-table__number' : undefined}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      {groups.map((group) => {
        const groupId = `cars-group-${group.id}`
        return (
          <tbody key={group.id}>
            <tr className="cars-table__group">
              <th id={groupId} scope="rowgroup" colSpan={COLUMNS.length}>
                {group.title} <span className="count">{group.cars.length}</span>
              </th>
            </tr>
            {group.cars.map((car) => {
              const carId = `cars-car-${String(car.id)}`
              const headers = (column: (typeof COLUMNS)[number]['id']) =>
                `${col(column)} ${groupId} ${carId}`
              const price = keyPrice(car)
              return (
                <tr key={car.id}>
                  <th
                    id={carId}
                    scope="row"
                    headers={`${col('car')} ${groupId}`}
                    className="cars-table__car"
                  >
                    <Link to={`/cars/${String(car.id)}`}>{carName(car)}</Link>
                  </th>
                  <td headers={headers('stage')}>
                    <StageBadge stage={car.stage} />
                  </td>
                  <td headers={headers('timing')} className="cars-table__number">
                    {carTiming(car, now).long}
                  </td>
                  <td headers={headers('amount')} className="cars-table__number">
                    {price && (
                      <>
                        <span className="cars-table__label">{price.label}</span>{' '}
                        {formatMoney(price.cents)}
                      </>
                    )}
                  </td>
                  <td headers={headers('next')}>{nextStep(car.stage)}</td>
                </tr>
              )
            })}
          </tbody>
        )
      })}
    </table>
  )
}

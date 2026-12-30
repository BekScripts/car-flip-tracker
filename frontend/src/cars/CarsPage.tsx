import { useEffect, useState } from 'react'
import { useSearchParams } from 'wouter'
import { fetchCars, type Car } from '../api/cars.ts'
import { useLoad } from '../api/data.ts'
import { ButtonLink } from '../components/Button.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { carName, keyPrice } from '../domain/cars.ts'
import { STAGES, type Stage } from '../domain/stages.ts'
import { daysBetween, formatDays, today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import '../components/Form.css'
import './cars.css'

const ALL_STAGES = Object.keys(STAGES) as Stage[]
const SEARCH_DELAY_MS = 300

export default function CarsPage() {
  // In the address, so going back to the list keeps the filter and the search.
  const [params, setParams] = useSearchParams()
  const stageParam = params.get('stage')
  const stage = ALL_STAGES.find((known) => known === stageParam) ?? null
  const [search, setSearch] = useState(params.get('q') ?? '')
  const query = useDebounced(search.trim(), SEARCH_DELAY_MS)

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

  return (
    <>
      <PageHeader title="Cars" action={<ButtonLink to="/cars/new">Add car</ButtonLink>} />
      <div className="field">
        <label htmlFor="car-search" className="visually-hidden">
          Search cars
        </label>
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
      <LoadedState result={{ ...cars, data: cars.data ?? shown }}>
        {(list) => (
          <CarGroups cars={list} stage={stage} searching={query !== ''} onStage={chooseStage} />
        )}
      </LoadedState>
    </>
  )
}

function CarGroups({
  cars,
  stage,
  searching,
  onStage,
}: {
  cars: Car[]
  stage: Stage | null
  searching: boolean
  onStage: (stage: Stage | null) => void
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

  const byStage = new Map<Stage, Car[]>()
  for (const car of cars) byStage.set(car.stage, [...(byStage.get(car.stage) ?? []), car])
  const shownStages = ALL_STAGES.filter((s) => byStage.has(s) && (stage === null || s === stage))
  const now = today()

  return (
    <>
      <div className="stage-filter" role="group" aria-label="Show stage">
        <FilterChip
          label="All"
          count={cars.length}
          pressed={stage === null}
          onClick={() => {
            onStage(null)
          }}
        />
        {ALL_STAGES.filter((s) => byStage.has(s) || s === stage).map((s) => (
          <FilterChip
            key={s}
            label={STAGES[s]}
            count={byStage.get(s)?.length ?? 0}
            pressed={stage === s}
            onClick={() => {
              onStage(stage === s ? null : s)
            }}
          />
        ))}
      </div>
      {shownStages.length === 0 && (
        <EmptyState title={searching ? 'No cars match your search' : 'No cars in this stage'} />
      )}
      {shownStages.map((s) => {
        const group = byStage.get(s) ?? []
        return (
          <section key={s} className="section" aria-labelledby={`stage-${s}`}>
            <h2 id={`stage-${s}`}>
              {STAGES[s]} <span className="count">{group.length}</span>
            </h2>
            <List>
              {group.map((car) => (
                <CarRow key={car.id} car={car} today={now} />
              ))}
            </List>
          </section>
        )
      })}
    </>
  )
}

function FilterChip({
  label,
  count,
  pressed,
  onClick,
}: {
  label: string
  count: number
  pressed: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className="chip" aria-pressed={pressed} onClick={onClick}>
      {label} <span className="count">{count}</span>
    </button>
  )
}

function CarRow({ car, today: now }: { car: Car; today: string }) {
  const price = keyPrice(car)
  const days = formatDays(daysBetween(car.stage_date, now))
  return (
    <ListRow
      to={`/cars/${String(car.id)}`}
      title={carName(car)}
      subtitle={
        <span className="car-row__stage">
          <StageBadge stage={car.stage} />
          <span>{days} in this stage</span>
        </span>
      }
      value={
        price && (
          <>
            <span className="car-row__price-label">{price.label}</span> {formatMoney(price.cents)}
          </>
        )
      }
    />
  )
}

/** The value, once it has stopped changing for a while. */
function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value)
    }, delayMs)
    return () => {
      clearTimeout(timer)
    }
  }, [value, delayMs])
  return settled
}

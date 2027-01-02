import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'wouter'
import { useLoad } from '../api/data.ts'
import { fetchInventory, type InventoryCar } from '../api/inventory.ts'
import { ButtonLink } from '../components/Button.tsx'
import { EmptyLine } from '../components/EmptyLine.tsx'
import { Icon } from '../components/Icon.tsx'
import { List } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Panel } from '../components/Panel.tsx'
import { StageMark } from '../components/StageMark.tsx'
import { LoadedState } from '../components/States.tsx'
import { STAGES, WORKING_STAGES, type Stage } from '../domain/stages.ts'
import { today } from '../format/date.ts'
import { useDebounced } from '../useDebounced.ts'
import { useMediaQuery } from '../useMediaQuery.ts'
import '../components/Form.css'
import { InventoryRow } from './InventoryRow.tsx'
import { InventoryTable } from './InventoryTable.tsx'
import './cars.css'

const ALL_STAGES = Object.keys(STAGES) as Stage[]
const SEARCH_DELAY_MS = 300

/** Where the rows become a table, and Bid calculator moves up beside Add car. */
const DESK = '(min-width: 56.25rem)'

/** Where the days held get a column of their own. */
const WIDE = '(min-width: 80rem)'

/** The two groups of the list, each in stage order. */
const GROUPS: readonly { id: string; title: string; stages: readonly Stage[] }[] = [
  { id: 'in-progress', title: 'In progress', stages: ['bidding', ...WORKING_STAGES] },
  { id: 'done', title: 'Sold and lost', stages: ['sold', 'lost'] },
]

interface Group {
  id: string
  title: string
  cars: InventoryCar[]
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
  const wide = useMediaQuery(WIDE)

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

  const cars = useLoad(`inventory ${query}`, (signal) => fetchInventory(query, signal))
  // Keep showing the last list while a new search loads, instead of a spinner on every key.
  const [shown, setShown] = useState<InventoryCar[]>()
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
        {(loaded) => (
          <CarGroups cars={loaded} stage={stage} searching={searching} desk={desk} wide={wide} />
        )}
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
  cars: InventoryCar[]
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
          label={<StageMark stage={s} />}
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
  wide,
}: {
  cars: InventoryCar[]
  stage: Stage | null
  searching: boolean
  desk: boolean
  wide: boolean
}) {
  if (cars.length === 0 && !searching) {
    return (
      <Panel
        title="No cars yet"
        action={
          <ButtonLink to="/cars/new" variant="quiet">
            Add your first car
          </ButtonLink>
        }
      >
        <EmptyLine>Add a car you are bidding on, or one you already have.</EmptyLine>
      </Panel>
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
    return (
      <Panel title={!searching && stage !== null ? STAGES[stage] : 'Cars'}>
        <EmptyLine>{searching ? 'No cars match your search' : 'No cars in this stage'}</EmptyLine>
      </Panel>
    )
  }
  // By all cars of the answer, so that choosing a stage moves nothing.
  const pictures = cars.some((car) => car.photo_id !== null)
  return groups.map((group) => (
    <Panel key={group.id} title={group.title} count={group.cars.length}>
      {desk ? (
        <InventoryTable
          name={group.title}
          done={group.id === 'done'}
          cars={group.cars}
          today={now}
          wide={wide}
          pictures={pictures}
          round={cars}
        />
      ) : (
        <List>
          {group.cars.map((car) => (
            <InventoryRow key={car.id} car={car} today={now} pictures={pictures} round={cars} />
          ))}
        </List>
      )}
    </Panel>
  ))
}

import { useDeferredValue, useState, type ComponentType } from 'react'
import { fetchCar, type CarDetail } from '../api/cars.ts'
import { useLoad, type Loaded } from '../api/data.ts'
import type { LoanDetail } from '../api/loans.ts'
import { OutOfSight } from '../components/out-of-sight.ts'
import { LoadedState, LoadingState } from '../components/States.tsx'
import { PURCHASED_STAGES } from '../domain/stages.ts'
import { CarTop } from './CarTop.tsx'
import { CarBid } from './sections/CarBid.tsx'
import { CarCosts } from './sections/CarCosts.tsx'
import { CarDetails } from './sections/CarDetails.tsx'
import { CarLoans } from './sections/CarLoans.tsx'
import { CarNotes } from './sections/CarNotes.tsx'
import { CarOffers, SoldOffers } from './sections/CarOffers.tsx'
import { CarPaperwork } from './sections/CarPaperwork.tsx'
import { CarPhotos } from './sections/CarPhotos.tsx'
import { CarPlan } from './sections/CarPlan.tsx'
import { CarResults } from './sections/CarResults.tsx'
import { NeedsAttention } from './sections/NeedsAttention.tsx'
import { useCarData, type CarData } from './useCarData.ts'
import './cars.css'

/** What a part of the page gets: the car, and what the page loads about it. */
export interface SectionProps extends CarData {
  car: CarDetail
  /** The same car as it loads, for a form that starts from it. */
  loaded: Loaded<CarDetail>
}

/**
 * The parts of the car page, each its own file in sections/. Each one leaves itself out where it
 * does not belong to the car's stage. One order for every width: the left column from top to
 * bottom, then the right one. From 900px they stand side by side, by CSS only, so turning a phone
 * keeps an open sheet, what was typed and the focus.
 */
const LEFT: readonly ComponentType<SectionProps>[] = [
  CarNotes,
  CarOffers,
  CarBid,
  CarResults,
  CarPlan,
  CarCosts,
  // A sold car shows its result first.
  SoldOffers,
]
/** So the notes come after the result there. */
const LEFT_SOLD = LEFT.filter((part) => part !== CarNotes).toSpliced(
  LEFT.indexOf(CarResults),
  0,
  CarNotes,
)
const RIGHT: readonly ComponentType<SectionProps>[] = [
  CarLoans,
  CarPaperwork,
  CarPhotos,
  CarDetails,
]

export default function CarPage({ params }: { params: Record<string, string | undefined> }) {
  const id = params.id ?? ''
  // A new screen for each car, so nothing of one car stays on the page of the next.
  return <CarScreen key={id} id={id} />
}

function CarScreen({ id }: { id: string }) {
  const loaded = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
  const about = useCarData(loaded.data)
  // The picture stands beside the name and the overdue check under the buttons. Waiting for the
  // first answer of each, also when it is that it failed, keeps the buttons and what is under them
  // from moving under a finger when it comes. The picture itself is not waited for.
  const checked = useLastAnswer(about.loans)
  const photosAsked = useLastAnswer(about.photos) !== null
  const car = loaded.data
  const bought = car !== undefined && PURCHASED_STAGES.includes(car.stage)
  const waiting = (bought && checked === null) || !photosAsked
  return (
    <div className="car">
      <CarTop loaded={loaded} about={about} ready={!waiting} />
      <LoadedState result={loaded}>
        {(data) => (
          <CarSections
            {...about}
            car={data}
            loaded={loaded}
            checked={bought ? checked : null}
            waiting={waiting}
          />
        )}
      </LoadedState>
    </div>
  )
}

function CarSections({
  checked,
  waiting,
  ...props
}: SectionProps & {
  /** The last answer about the car's loans. None before the first, and for a car not bought. */
  checked: Loaded<LoanDetail[]> | null
  waiting: boolean
}) {
  const { car } = props
  // The parts are there but hidden while the page waits, so those that load for themselves ask at
  // the same time: in the render right after the page has asked. Once it is ready they show at once.
  const asked = useDeferredValue(true, !waiting) || !waiting
  return (
    <>
      {waiting && <LoadingState />}
      {!waiting && checked && <NeedsAttention loans={checked} />}
      {asked && (
        <OutOfSight value={waiting}>
          <div className="car__columns" hidden={waiting}>
            <div className="car__column">
              {(car.stage === 'sold' ? LEFT_SOLD : LEFT).map((Section) => (
                // The same key in both orders, so what is typed stays when the stage changes.
                <Section key={LEFT.indexOf(Section)} {...props} />
              ))}
            </div>
            <div className="car__column">
              {RIGHT.map((Section, i) => (
                <Section key={i} {...props} />
              ))}
            </div>
          </div>
        </OutOfSight>
      )}
    </>
  )
}

/**
 * The last answer of a load: its data or its error. While it loads again, as after a save, the
 * last answer stays until the new one is there. Null until the first answer.
 */
function useLastAnswer<T>(result: Loaded<T>): Loaded<T> | null {
  const [last, setLast] = useState<Loaded<T> | null>(null)
  if (!result.loading && (last?.data !== result.data || last?.error !== result.error)) {
    setLast(result)
  }
  return result.loading ? last : result
}

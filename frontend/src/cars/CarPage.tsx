import { useDeferredValue, useState, type ComponentType } from 'react'
import { fetchCar, type CarDetail } from '../api/cars.ts'
import { useLoad, type Loaded } from '../api/data.ts'
import { fetchCarLoans, type LoanDetail } from '../api/loans.ts'
import { ButtonLink } from '../components/Button.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { OutOfSight } from '../components/out-of-sight.ts'
import { LoadedState, LoadingState } from '../components/States.tsx'
import { carName } from '../domain/cars.ts'
import { PURCHASED_STAGES } from '../domain/stages.ts'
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
import { CarSummary } from './sections/CarSummary.tsx'
import { DeleteCar } from './sections/DeleteCar.tsx'
import { NeedsAttention } from './sections/NeedsAttention.tsx'
import { NextStep } from './sections/NextStep.tsx'
import { StageTracker } from './sections/StageTracker.tsx'
import './cars.css'

/** What a part of the page gets: the car, and its loans for a bought car. */
export interface SectionProps {
  car: CarDetail
  /** The same car as it loads, for a form that starts from it. */
  loaded: Loaded<CarDetail>
  loans: Loaded<LoanDetail[]>
}

/**
 * The parts of the car page, each its own file in sections/. Each one leaves itself out where it
 * does not belong to the car's stage. One order for every width: the left column from top to
 * bottom, then the right one. From 900px they stand side by side, by CSS only, so turning a phone
 * keeps an open sheet, what was typed and the focus.
 */
const LEFT: readonly ComponentType<SectionProps>[] = [
  NextStep,
  CarNotes,
  CarOffers,
  CarBid,
  CarResults,
  CarPlan,
  CarCosts,
  // A sold car shows its result first.
  SoldOffers,
]
/** So the notes stand second there too. */
const LEFT_SOLD = LEFT.filter((part) => part !== CarNotes).toSpliced(
  LEFT.indexOf(CarResults),
  0,
  CarNotes,
)
const RIGHT: readonly ComponentType<SectionProps>[] = [
  CarLoans,
  CarPaperwork,
  CarPhotos,
  StageTracker,
  CarDetails,
  DeleteCar,
]

export default function CarPage({ params }: { params: Record<string, string | undefined> }) {
  const id = params.id ?? ''
  // A new screen for each car, so nothing of one car stays on the page of the next.
  return <CarScreen key={id} id={id} />
}

function CarScreen({ id }: { id: string }) {
  const car = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
  return (
    <div className="car">
      <PageHeader
        title={car.data ? carName(car.data) : 'Car'}
        back={{ to: '/cars', label: 'Cars' }}
        action={
          car.data && (
            <ButtonLink to={`/cars/${id}/edit`} variant="secondary" icon="edit">
              Edit
            </ButtonLink>
          )
        }
      />
      <LoadedState result={car}>{(data) => <CarSections car={data} loaded={car} />}</LoadedState>
    </div>
  )
}

function CarSections({ car, loaded }: Omit<SectionProps, 'loans'>) {
  // Only a bought car can be in a loan. For the others nothing is asked, but the hook stays in its
  // place, so the page keeps its state when the stage changes.
  const bought = PURCHASED_STAGES.includes(car.stage)
  const loans = useLoad(bought ? `loans of car ${String(car.id)}` : 'no loans', (signal) =>
    bought ? fetchCarLoans(car.id, signal) : Promise.resolve([]),
  )
  const checked = useLastAnswer(loans)
  // The overdue check stands above the next step. Waiting for its first answer keeps the main
  // button from moving under a finger when it comes. The parts are there but hidden meanwhile, so
  // they ask for their own data at the same time: in the render right after the loans are asked.
  const waiting = bought && checked === null
  // Once the loans have answered they show at once, even when that answer came first.
  const asked = useDeferredValue(true, !waiting) || !waiting
  const props = { car, loaded, loans }
  return (
    <>
      {waiting ? <LoadingState /> : <CarSummary car={car} />}
      {bought && checked && <NeedsAttention loans={checked} />}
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

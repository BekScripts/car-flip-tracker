import type { ReactNode } from 'react'
import type { CarDetail } from '../api/cars.ts'
import type { Loaded } from '../api/data.ts'
import { smallFileUrl } from '../api/files.ts'
import { Day, Details } from '../components/Details.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { StageChip } from '../components/StageChip.tsx'
import { StageStrip } from '../components/StageStrip.tsx'
import { carName, TITLE_TYPES } from '../domain/cars.ts'
import { STAGES } from '../domain/stages.ts'
import { daysInStage, stageSteps, type StageTime } from '../domain/stageSteps.ts'
import { formatDate, formatDays, formatShortDate, today } from '../format/date.ts'
import { CarActions } from './CarActions.tsx'
import { CarFigures } from './CarFigures.tsx'
import { SmallPicture } from './SmallPicture.tsx'
import type { CarData } from './useCarData.ts'
import './CarTop.css'

const BACK = { to: '/cars', label: 'Cars' }

/**
 * The top of the car page: which car, what can be done, its stages and the figures that matter now.
 * Only the name until the page is ready, so that nothing moves under a finger. The title stays the
 * same element, for the focus.
 */
export function CarTop({
  loaded,
  about,
  ready,
}: {
  loaded: Loaded<CarDetail>
  about: CarData
  ready: boolean
}) {
  const car = loaded.data
  if (car === undefined || !ready) {
    return <PageHeader title={car ? carName(car) : 'Car'} back={BACK} actions={null} />
  }
  const { photos, expenses, canAddPhotos } = about
  const photo = photos.data?.photos[0]
  const facts = factsOf(car)
  return (
    <PageHeader
      title={carName(car)}
      back={BACK}
      picture={
        photo && (
          <SmallPicture key={photo.id} address={smallFileUrl(photo.id)} round={photos.data} />
        )
      }
      beside={
        <>
          <StageChip stage={car.stage} />
          <span>
            <Since car={car} />
          </span>
        </>
      }
      actions={
        <CarActions
          car={car}
          loaded={loaded}
          expenses={expenses}
          canAddPhotos={canAddPhotos}
        />
      }
      below={
        <>
          <Stages car={car} />
          <CarFigures car={car} {...about} />
        </>
      }
    >
      {facts.length > 0 ? facts.map((fact, i) => <p key={i}>{fact}</p>) : undefined}
    </PageHeader>
  )
}

/** How long the car has been in its stage, or the day it was sold or lost. */
function Since({ car }: { car: CarDetail }) {
  const day = (date: string) => <Day>{formatDate(date)}</Day>
  // The database makes sure a sold car has its sale date.
  if (car.stage === 'sold') return <>Sold {day(car.sale_date ?? car.stage_date)}</>
  if (car.stage === 'lost') return <>Lost {day(car.stage_date)}</>
  const days = daysInStage(car, today())
  if (days === null) return <>In this stage since {day(car.stage_date)}</>
  return (
    <>
      <strong>{formatDays(days)}</strong> in this stage
      {/* The other stages have their strip, with this date, and every change under it. */}
      {car.stage === 'bidding' && <>, since {day(car.stage_date)}</>}
    </>
  )
}

/** Up to three lines, each only with what is filled in. */
function factsOf(car: CarDetail): ReactNode[] {
  const { mileage, color, title_type: title, vin, lot_number: lot, auction_source: auction } = car
  const has = (...parts: unknown[]) => parts.some((part) => part !== null && part !== '')
  return [
    has(mileage, color, title) && (
      <Details
        parts={[
          mileage !== null && `${mileage.toLocaleString('en-US')} miles`,
          color,
          title && `${TITLE_TYPES[title]} title`,
        ]}
      />
    ),
    has(vin) && (
      <>
        VIN <span className="vin">{vin}</span>
      </>
    ),
    has(lot, auction) && <Details parts={[lot && `Lot ${lot}`, auction]} />,
  ].filter((line) => line !== false)
}

/**
 * The stages of a bought car, and every change with its date under them: a phone has no room for
 * dates in the strip. Bidding and lost have no strip, and the day of the one change they can have
 * is beside the name already.
 */
function Stages({ car }: { car: CarDetail }) {
  const now = today()
  const steps = stageSteps(car, now)
  const changes = car.stage_changes
  return (
    <>
      {steps.length > 0 && <StageStrip steps={steps.map((step) => inWords(step, now))} />}
      {(steps.length > 0 || changes.length > 1) && (
        <details className="history">
          <summary>Every stage change ({changes.length})</summary>
          <ol>
            {changes.map((change) => (
              <li key={change.id}>
                {formatDate(change.date)}: {STAGES[change.stage]}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  )
}

function inWords({ stage, state, date, days }: StageTime, now: string) {
  const short = date === undefined ? undefined : formatShortDate(date, now)
  return {
    stage,
    state,
    // A sale is over in a day.
    date: state === 'now' && stage !== 'sold' && short !== undefined ? `Since ${short}` : short,
    days: days === undefined ? undefined : formatDays(days),
  }
}

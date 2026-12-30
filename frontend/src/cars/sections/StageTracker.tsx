import type { CarDetail } from '../../api/cars.ts'
import { STAGES, type Stage } from '../../domain/stages.ts'
import { formatDate } from '../../format/date.ts'

const ROAD: readonly Stage[] = ['bidding', 'bought', 'shipping', 'repair', 'listed', 'sold']
const LOST_ROAD: readonly Stage[] = ['bidding', 'lost']

/**
 * Where the car is on its way from auction to sale, and every stage change with its date. The
 * track runs across where its own column has room for every name and date, and down elsewhere.
 */
export function StageTracker({ car }: { car: CarDetail }) {
  const road = car.stage === 'lost' ? LOST_ROAD : ROAD
  const current = road.indexOf(car.stage)
  const lastDate = (stage: Stage) =>
    car.stage_changes.findLast((change) => change.stage === stage)?.date

  return (
    <section className="section car-progress" aria-labelledby="tracker-title">
      <h2 id="tracker-title">Progress</h2>
      <ol className={`tracker tracker--${String(road.length)}`}>
        {road.map((stage, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'next'
          const date = state === 'next' ? undefined : lastDate(stage)
          return (
            <li
              key={stage}
              className={`tracker__step tracker__step--${state}`}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className="tracker__mark" aria-hidden="true" />
              <span className="tracker__name">
                {STAGES[stage]}
                {state === 'done' && <span className="visually-hidden"> (done)</span>}
              </span>
              {date && <span className="tracker__date">{formatDate(date)}</span>}
            </li>
          )
        })}
      </ol>
      {car.stage_changes.length > 1 && (
        <details className="history">
          <summary>Every stage change ({car.stage_changes.length})</summary>
          <ol>
            {car.stage_changes.map((change) => (
              <li key={change.id}>
                {formatDate(change.date)}: {STAGES[change.stage]}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}

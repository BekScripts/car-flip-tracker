import { STAGES, type Stage } from '../domain/stages.ts'
import './StageStrip.css'

/** The stages of a car that was bought, in order. */
type StripStage = Extract<Stage, 'bought' | 'shipping' | 'repair' | 'listed' | 'sold'>

export interface StageStep {
  stage: StripStage
  /** Skipped: the car went past it. Next: the usual stage after this one. */
  state: 'done' | 'skipped' | 'now' | 'next' | 'later'
  /** When it began, such as "Nov 24" or "Since Dec 2". Left out on a phone. */
  date?: string
  /** How long it took, or has taken so far, such as "3 days". */
  days?: string
}

/**
 * Where a car is on its way from bought to sold, with the days in each stage. It shows the words
 * it is given and works out none. A car that is still on the auction list, or lost, has no strip.
 */
export function StageStrip({ steps }: { steps: readonly StageStep[] }) {
  // Safari drops the list role when the numbers are hidden, unless it is set.
  return (
    <ol className="stage-strip" role="list" aria-label="Stages">
      {steps.map(({ stage, state, date, days }) => (
        <li
          key={stage}
          className={`stage-strip__step stage-strip__step--${state} stage-strip__step--${stage}`}
          aria-current={state === 'now' ? 'step' : undefined}
        >
          <span className="stage-strip__name">
            {STAGES[stage]}
            {state === 'done' && <span className="visually-hidden"> (done)</span>}
          </span>{' '}
          <span>
            {state === 'skipped' && 'Skipped'}
            {state === 'next' && 'Next'}
            {date !== undefined && (
              <span className="stage-strip__date">
                {date}
                {days !== undefined && ', '}
              </span>
            )}
            {days}
          </span>
        </li>
      ))}
    </ol>
  )
}

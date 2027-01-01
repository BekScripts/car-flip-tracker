import { STAGES, type Stage } from '../domain/stages.ts'
import './StageMark.css'

/** A stage in a list or a table: a small square in its color, and always its name. */
export function StageMark({ stage }: { stage: Stage }) {
  return <span className={`stage-mark stage-mark--${stage}`}>{STAGES[stage]}</span>
}

import { STAGES, type Stage } from '../domain/stages.ts'
import './StageChip.css'

/** The stage at the top of a car: its name on its color. Elsewhere, use a StageMark. */
export function StageChip({ stage }: { stage: Stage }) {
  return <span className={`stage-chip stage-chip--${stage}`}>{STAGES[stage]}</span>
}

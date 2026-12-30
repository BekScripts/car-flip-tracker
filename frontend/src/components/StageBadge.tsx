import { STAGES, type Stage } from '../domain/stages.ts'
import './StageBadge.css'

export function StageBadge({ stage }: { stage: Stage }) {
  return <span className={`stage-badge stage-badge--${stage}`}>{STAGES[stage]}</span>
}

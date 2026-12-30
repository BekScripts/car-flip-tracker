import type { ReactNode } from 'react'
import './Stat.css'

/** A label with a large number. Put several in a StatGroup to show them side by side. */
export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <dl className="stat">
      <dt>{label}</dt>
      <dd className="stat__value">{value}</dd>
      {note !== undefined && <dd className="stat__note">{note}</dd>}
    </dl>
  )
}

export function StatGroup({ children }: { children: ReactNode }) {
  return <div className="stat-group">{children}</div>
}

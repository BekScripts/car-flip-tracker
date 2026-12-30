import type { ReactNode } from 'react'
import { formatMoney } from '../format/money.ts'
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

/** One panel, with lines between the stats that follow how they wrap. */
export function StatGroup({ children }: { children: ReactNode }) {
  return <div className="stat-group">{children}</div>
}

/** The one large amount of a screen. The cents are smaller, but always there. */
export function Figure({ label, cents, note }: { label: string; cents: number; note?: ReactNode }) {
  const text = formatMoney(cents)
  const point = text.lastIndexOf('.')
  return (
    <dl className="figure">
      <dt>{label}</dt>
      <dd className="figure__value">
        {text.slice(0, point)}
        <span className="figure__cents">{text.slice(point)}</span>
      </dd>
      {note !== undefined && <dd className="figure__note">{note}</dd>}
    </dl>
  )
}

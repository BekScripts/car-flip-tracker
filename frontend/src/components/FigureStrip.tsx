import type { ReactNode } from 'react'
import { Icon } from './Icon.tsx'
import { RetryButton } from './States.tsx'
import './FigureStrip.css'

export interface StripFigure {
  label: string
  /** An amount, a Profit or a number of days. Left out while it is not known. */
  value?: ReactNode
  /** Said in place of a value that there is none of, such as "No plan yet". Never $0.00. */
  missing?: string
  /** One line under it. */
  note?: ReactNode
}

/**
 * The three to five figures of a page in one row, and two beside each other on a phone. The labels
 * are there from the start, so that loading and a failed load take the same room as the figures.
 */
export function FigureStrip({
  figures,
  loading = false,
  error = null,
  partly = null,
  onRetry,
}: {
  figures: readonly StripFigure[]
  /** Without figures yet. While the ones from before load again, they stay. */
  loading?: boolean
  error?: string | null
  /**
   * For when only some figures could not be loaded: those say so themselves, and the others stay.
   * Then one line under them has the reason, or says that they are being asked for again.
   */
  partly?: { title: string; error: string } | 'loading' | null
  onRetry?: () => void
}) {
  const waiting = loading || error !== null
  return (
    <div className={waiting ? 'figure-strip figure-strip--waiting' : 'figure-strip'}>
      <dl className="figure-strip__figures">
        {figures.map(({ label, value, missing, note }) => (
          <div key={label} className="figure-strip__figure">
            <dt>{label}</dt>
            {value === undefined ? (
              <dd className="figure-strip__value figure-strip__value--missing">{missing}</dd>
            ) : (
              <dd className="figure-strip__value">{value}</dd>
            )}
            {note !== undefined && <dd className="figure-strip__note">{note}</dd>}
          </div>
        ))}
      </dl>
      {error !== null ? (
        <Failed title="Could not load the figures." error={error} onRetry={onRetry} />
      ) : loading || partly === 'loading' ? (
        <div className={stateClass(!loading)} role="status" data-loading>
          <span className="spinner" aria-hidden="true" />
          Loading…
        </div>
      ) : (
        partly !== null && <Failed under {...partly} onRetry={onRetry} />
      )}
    </div>
  )
}

/** In the room of the figures, or under them. */
const stateClass = (under: boolean) =>
  under ? 'figure-strip__state figure-strip__state--under' : 'figure-strip__state'

function Failed({
  title,
  error,
  under = false,
  onRetry,
}: {
  title: string
  error: string
  under?: boolean
  onRetry?: () => void
}) {
  return (
    <div className={stateClass(under)}>
      <p className="figure-strip__error" role="alert">
        <Icon name="warning" />
        <span>
          <strong>{title}</strong> {error}
        </span>
      </p>
      {onRetry && <RetryButton onRetry={onRetry} />}
    </div>
  )
}

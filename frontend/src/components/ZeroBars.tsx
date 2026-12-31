import type { ReactNode } from 'react'
import './ZeroBars.css'

export interface ZeroBar {
  label: string
  value: number
  /** The value as shown, with its sign, such as "Loss −$650.00". */
  text: ReactNode
  /** Under the bar: what the value is made up of. */
  details?: ReactNode
}

/**
 * Values that can be below 0, each with a bar from the same zero line: to the right above 0 and to
 * the left below it. All bars share one scale. The text carries the value and its sign, and the
 * bar only repeats it, so it is hidden from screen readers. A value of 0 has only the line.
 */
export function ZeroBars({ bars }: { bars: readonly ZeroBar[] }) {
  const lowest = Math.min(0, ...bars.map((bar) => bar.value))
  const highest = Math.max(0, ...bars.map((bar) => bar.value))
  const percent = (part: number) =>
    `${String(highest > lowest ? (part / (highest - lowest)) * 100 : 0)}%`
  return (
    <ul className="zero-bars" role="list">
      {bars.map(({ label, value, text, details }) => (
        <li key={label} className="zero-bars__row">
          <span className="zero-bars__label">{label}</span>{' '}
          <span className="zero-bars__text">{text}</span>
          <span className="zero-bars__track" aria-hidden="true">
            {value > 0 && (
              <span
                className="zero-bars__fill zero-bars__fill--above"
                style={{ left: percent(-lowest), width: percent(value) }}
              />
            )}
            {value < 0 && (
              <span
                className="zero-bars__fill zero-bars__fill--below"
                style={{ right: percent(highest), width: percent(-value) }}
              />
            )}
            <span className="zero-bars__zero" style={{ left: percent(-lowest) }} />
          </span>{' '}
          {details !== undefined && <span className="zero-bars__details">{details}</span>}
        </li>
      ))}
    </ul>
  )
}

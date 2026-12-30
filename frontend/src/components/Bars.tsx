import './Bars.css'

export interface Bar {
  label: string
  value: number
  /** The value as shown, such as "$1,250.00". */
  text: string
}

/**
 * Values side by side, each with a bar as long as its share of the largest. The text carries the
 * value, the bar only repeats it. A value of 0 or below has no bar.
 */
export function Bars({ bars }: { bars: readonly Bar[] }) {
  const largest = Math.max(0, ...bars.map((bar) => bar.value))
  return (
    <ul className="bars" role="list">
      {bars.map((bar) => (
        <li key={bar.label} className="bars__row">
          <span className="bars__label">{bar.label}</span>
          <span className="bars__text">{bar.text}</span>
          <span className="bars__track" aria-hidden="true">
            <span
              className="bars__fill"
              style={{ width: `${String(largest > 0 ? (Math.max(0, bar.value) / largest) * 100 : 0)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  )
}

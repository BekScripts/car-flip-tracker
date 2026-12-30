import { formatProfit } from '../format/money.ts'
import './Profit.css'

/** A signed profit or loss. The sign carries the meaning, the color only repeats it. */
export function Profit({ cents }: { cents: number }) {
  const kind = cents > 0 ? 'gain' : cents < 0 ? 'loss' : 'even'
  return <span className={`profit profit--${kind}`}>{formatProfit(cents)}</span>
}

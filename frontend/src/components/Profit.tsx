import { formatProfit } from '../format/money.ts'
import './Profit.css'

/**
 * A signed profit or loss. The sign carries the meaning, the color only repeats it. With `word`,
 * "Profit" or "Loss" goes before the amount. Off by default, for screens that already say it.
 */
export function Profit({ cents, word = false }: { cents: number; word?: boolean }) {
  const kind = cents > 0 ? 'gain' : cents < 0 ? 'loss' : 'even'
  return (
    <span className={`profit profit--${kind}`}>
      {word && `${cents < 0 ? 'Loss' : 'Profit'} `}
      {formatProfit(cents)}
    </span>
  )
}

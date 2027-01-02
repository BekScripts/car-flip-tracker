import { useState } from 'react'
import type { CarDetail } from '../api/cars.ts'
import type { Loaded } from '../api/data.ts'
import { FigureStrip, type StripFigure } from '../components/FigureStrip.tsx'
import { useTryingAgain } from '../components/focus.ts'
import { Profit } from '../components/Profit.tsx'
import { formatDays } from '../format/date.ts'
import { formatMoney, formatProfit } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import type { CarData } from './useCarData.ts'

/** What is known from a request: its data, or that it is not there. */
type Answer<T> = { data: T } | 'loading' | 'failed'

interface Figure extends StripFigure {
  state?: 'loading' | 'failed'
}

// Takes the room of a line that is not there yet.
const ONE_LINE = '\u00a0'

/**
 * The last answer stays while it loads again after a save, but never beside an error: that is what
 * the part below does too. Only Cost so far and Result keep their figures then, so with `keeps`
 * they stay here as well.
 */
function useAnswer<T>(loaded: Loaded<T>, keeps = false): Answer<T> {
  const tryingAgain = useTryingAgain(loaded)
  const { data, error } = loaded
  if (data !== undefined && (keeps || (error === null && !tryingAgain))) return { data }
  return error === null ? 'loading' : 'failed'
}

/** A figure of an answer, or what is said in its place. `note` keeps its room meanwhile. */
function from<T>(
  answer: Answer<T>,
  label: string,
  show: (data: T) => Partial<Figure>,
  note?: string,
): Figure {
  if (answer === 'loading') return { label, missing: 'Loading…', note, state: 'loading' }
  if (answer === 'failed') return { label, missing: 'Could not load', note, state: 'failed' }
  return { label, ...show(answer.data) }
}

/** An amount of the car itself. Zero is an amount. */
const own = (label: string, cents: number | null, missing: string): Figure =>
  cents === null ? { label, missing } : { label, value: formatMoney(cents) }

/**
 * The figures that matter in the car's stage. Each is the one its part below shows, from the same
 * answer, and none is worked out here.
 */
export function CarFigures({ car, ...about }: { car: CarDetail } & CarData) {
  const results = useAnswer(about.results, true)
  const comparison = useAnswer(about.comparison)
  const offers = useAnswer(about.offers)
  const saleAtAsking = useAnswer(about.saleAtAsking)
  const estimates = useAnswer(about.estimates)
  const atMaxBid = useAnswer(about.atMaxBid)

  const cost = (label: string, note?: string) =>
    from(results, label, (data) => ({ value: formatMoney(data.total_cost_cents), note }), note)
  const cash = from(results, 'Your cash in it', ({ money_tied_up_cents: cents }) =>
    // None for a car that was sold on another device just now.
    cents === null ? { missing: 'Not known' } : { value: formatMoney(cents) },
  )
  const held = from(results, 'Held', (data) => ({ value: formatDays(data.days_held) }))

  let figures: Figure[]
  let asked: Loaded<unknown>[]
  switch (car.stage) {
    case 'bidding': {
      asked = [about.estimates, about.atMaxBid]
      const expected = from(estimates, 'Expected sale', (plan) =>
        noPlan(plan.saved, plan.expected_sale_price_cents),
      )
      const atBid = (label: string, show: (cost: number, profit: number) => Partial<Figure>) => {
        if (car.max_bid_cents === null) return { label, missing: 'No max bid yet' }
        // Why there is none is the same as for the expected sale.
        if (expected.value === undefined) return { ...expected, label }
        return from(atMaxBid, label, (data) =>
          'refusal' in data
            ? { missing: 'No sale price yet' }
            : show(data.total_cost_cents, data.profit_cents),
        )
      }
      figures = [
        own('Your max bid', car.max_bid_cents, 'Not set'),
        atBid('All in at that bid', (cents) => ({ value: formatMoney(cents) })),
        expected,
        atBid('Profit at that bid', (_, profit) => ({
          label: profit < 0 ? 'Loss at that bid' : 'Profit at that bid',
          value: <Profit cents={profit} />,
        })),
      ]
      break
    }
    case 'listed':
      asked = [about.results, about.saleAtAsking]
      figures = [
        cost('Cost so far', 'Also the break-even'),
        {
          ...own('Asking', car.asking_price_cents, 'No price yet'),
          note: bestOffer(offers),
        },
        car.asking_price_cents === null
          ? { label: 'Profit at asking', missing: 'No price yet' }
          : from(
              saleAtAsking,
              'Profit at asking',
              (sale) =>
                'refusal' in sale
                  ? // The reason is under "If it sells for".
                    { missing: 'Not possible today' }
                  : {
                      label: sale.profit_cents < 0 ? 'Loss at asking' : 'Profit at asking',
                      value: <Profit cents={sale.profit_cents} />,
                      note: 'Without selling fees',
                    },
              'Without selling fees',
            ),
        cash,
        held,
      ]
      break
    case 'sold':
      asked = [about.results]
      figures = [
        own('Sold for', car.sale_price_cents, 'Not known'),
        cost('Total cost'),
        from(results, 'Profit', ({ profit_cents: cents }) =>
          cents === null
            ? { missing: 'Not known' }
            : { label: cents < 0 ? 'Loss' : 'Profit', value: <Profit cents={cents} /> },
        ),
        from(results, 'Return', ({ return_basis_points: percent }) =>
          percent === null ? { missing: 'No cost' } : { value: formatPercent(percent) },
        ),
        held,
      ]
      break
    case 'lost':
      asked = []
      figures = [
        own('It went for', car.lost_sold_for_cents, 'Not known'),
        own('Your max bid', car.max_bid_cents, 'Not set'),
      ]
      break
    default:
      asked = [about.results, about.comparison]
      figures = [
        cost('Cost so far', 'Also the break-even'),
        from(comparison, 'Expected sale', (plan) =>
          noPlan(plan.saved_estimates, plan.expected_sale_price_cents),
        ),
        from(
          comparison,
          'Expected profit',
          (plan) => {
            const { expected_profit_cents: expected, planned_profit_cents: planned } = plan
            if (!plan.saved_estimates || expected === null) return noPlan(plan.saved_estimates, null)
            return {
              label: expected < 0 ? 'Expected loss' : 'Expected profit',
              value: <Profit cents={expected} />,
              note: planned === null ? undefined : `Planned ${formatProfit(planned)}`,
            }
          },
          ONE_LINE,
        ),
        cash,
        held,
      ]
  }

  return <Strip figures={figures} asked={asked} />
}

/** The expected sale price, or why there is none. The user's defaults are no plan. */
function noPlan(saved: boolean, cents: number | null): Partial<Figure> {
  if (!saved) return { missing: 'No plan yet' }
  return cents === null ? { missing: 'No sale price yet' } : { value: formatMoney(cents) }
}

/** The API sends the highest first. That it could not be loaded is said in full under "Offers". */
function bestOffer(offers: Answer<{ offers: { amount_cents: number }[] }>): string {
  if (offers === 'loading') return ONE_LINE
  if (offers === 'failed') return 'Could not load the offers'
  const best = offers.data.offers[0]
  return best === undefined ? 'No offers yet' : `Best offer ${formatMoney(best.amount_cents)}`
}

/**
 * The first time, the figures come together. From then on each one waits and fails for itself, and
 * Try again asks only for what failed.
 */
function Strip({ figures, asked }: { figures: Figure[]; asked: Loaded<unknown>[] }) {
  const [shown, setShown] = useState(false)
  const all = (state: Figure['state']) => figures.every((figure) => figure.state === state)
  const waiting = figures.some(({ state }) => state === 'loading')
  if (!waiting && !shown) setShown(true)

  const failed = asked.filter(({ error }) => error !== null)
  const error = failed[0]?.error ?? null
  const tryingAgain = useTryingAgain({
    loading: error === null && asked.some(({ loading }) => loading),
    error,
  })
  const loading = (waiting && !shown) || all('loading')
  let partly: { title: string; error: string } | 'loading' | null = null
  if (error !== null) {
    // Otherwise they all show, but from before.
    const gaps = figures.some(({ state }) => state === 'failed')
    partly = {
      title: gaps ? 'Could not load all figures.' : 'Could not load the latest figures.',
      error,
    }
  } else if (tryingAgain) {
    partly = 'loading'
  }
  return (
    <FigureStrip
      figures={figures}
      loading={loading}
      error={!loading && all('failed') ? error : null}
      partly={partly}
      onRetry={() => {
        for (const { reload } of failed) reload()
      }}
    />
  )
}

import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { calculateBid, type AtBid, type Estimates, type MaxBid } from '../api/bids.ts'
import { useLoad } from '../api/data.ts'
import { MoneyField, PercentField, SelectField } from '../components/fields.tsx'
import { FormContext } from '../components/form-context.ts'
import { Profit } from '../components/Profit.tsx'
import { ErrorState } from '../components/States.tsx'
import { formatDollars, formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import { useDebounced } from '../useDebounced.ts'
import { estimatesOf, problemsOf, type BidDraft, type TargetKind } from './draft.ts'
import './bids.css'

// Long enough to skip the keys in between, short enough to feel live.
const CALCULATE_DELAY_MS = 250

const TARGET_KINDS: readonly { value: TargetKind; label: string }[] = [
  { value: 'amount', label: 'An amount' },
  { value: 'percent', label: 'A percentage of the total cost' },
]

type SetDraft = Dispatch<SetStateAction<BidDraft>>

/**
 * Only answers worked out for exactly what is on screen. Anything older is left out, because a
 * stale "below your max" is worse than none.
 */
export interface BidFigures {
  /** For the estimates on screen. Undefined until it is worked out for them. */
  maxBid: MaxBid | null | undefined
  /** For the bid and estimates on screen. Null without a bid, undefined until worked out. */
  atBid: AtBid | null | undefined
  /** Why the last try to work it out failed. */
  error: string | null
  retry: () => void
  /** Some amounts cannot be read, so nothing is worked out or saved. */
  unreadable: boolean
}

const TARGET_FIELDS = ['target_profit_cents', 'target_profit_basis_points']

function withoutProblems(
  problems: BidDraft['problems'],
  fields: readonly string[],
): BidDraft['problems'] {
  return Object.fromEntries(Object.entries(problems).filter(([field]) => !fields.includes(field)))
}

/** Sets one field of the draft, with its problem when it cannot be read. */
function setterOf(onChange: SetDraft) {
  return <K extends keyof BidDraft>(field: K) =>
    (value: BidDraft[K], problem = '') => {
      onChange((previous) => {
        const problems = withoutProblems(previous.problems, [field])
        return {
          ...previous,
          [field]: value,
          problems: problem ? { ...problems, [field]: problem } : problems,
        }
      })
    }
}

/**
 * The maximum bid, what the current bid would lead to, and the estimates behind them. The server
 * does every calculation. The children get the figures, for buttons that use them.
 */
export function BidCalculator({
  draft,
  onChange,
  children,
}: {
  draft: BidDraft
  onChange: SetDraft
  children?: (figures: BidFigures) => ReactNode
}) {
  const [bid, setBid] = useState<number | null>(null)
  const [bidProblem, setBidProblem] = useState('')
  const figures = useBidFigures(draft, bid, bidProblem)
  const set = setterOf(onChange)
  // The fields are not in a Form, so this is how they show what cannot be read.
  const errors = { ...problemsOf(draft), ...(bidProblem && { bid_cents: bidProblem }) }

  return (
    <div className="bid-calculator">
      <FormContext value={{ saving: false, errors }}>
        <MaxBidPanel figures={figures} />
        <div className="bid-now">
          <MoneyField
            label="Current bid"
            name="bid_cents"
            value={bid}
            onChange={(value, problem) => {
              setBid(value)
              setBidProblem(problem)
            }}
          />
        </div>
        <Verdict figures={figures} bidEntered={bid !== null || bidProblem !== ''} />

        <h3 className="bid-calculator__heading">Estimates</h3>
        <MoneyField
          label="Expected sale price"
          name="expected_sale_price_cents"
          value={draft.expected_sale_price_cents}
          onChange={set('expected_sale_price_cents')}
        />
        <MoneyField
          label="Repairs"
          name="repairs_cents"
          value={draft.repairs_cents}
          onChange={set('repairs_cents')}
        />
        <MoneyField
          label="Shipping"
          name="shipping_cents"
          value={draft.shipping_cents}
          onChange={set('shipping_cents')}
        />
        <MoneyField
          label="Selling costs"
          name="selling_costs_cents"
          hint="Advertising and selling fees"
          value={draft.selling_costs_cents}
          onChange={set('selling_costs_cents')}
        />
        <MoneyField
          label="Other costs"
          name="other_costs_cents"
          hint="Title, inspection, storage, fuel and so on"
          value={draft.other_costs_cents}
          onChange={set('other_costs_cents')}
        />
        <FeeAndTargetFields draft={draft} onChange={onChange} />
      </FormContext>
      {children?.(figures)}
    </div>
  )
}

/** The auction fees and the target profit: what estimates and the user's defaults share. */
export function FeeAndTargetFields({ draft, onChange }: { draft: BidDraft; onChange: SetDraft }) {
  const set = setterOf(onChange)
  return (
    <>
      <PercentField
        label="Auction fee"
        name="auction_fee_basis_points"
        hint="Of the bid"
        value={draft.auction_fee_basis_points}
        onChange={set('auction_fee_basis_points')}
      />
      <MoneyField
        label="Fixed auction fee"
        name="auction_fee_fixed_cents"
        hint="Added to every bid, such as a gate or internet fee"
        value={draft.auction_fee_fixed_cents}
        onChange={set('auction_fee_fixed_cents')}
      />
      <SelectField
        label="Target profit as"
        name="target_kind"
        value={draft.target_kind}
        onChange={(kind) => {
          if (kind === null) return
          // The target field starts empty again, so what could not be read before is gone.
          onChange((previous) => ({
            ...previous,
            target_kind: kind,
            problems: withoutProblems(previous.problems, TARGET_FIELDS),
          }))
        }}
        options={TARGET_KINDS}
        required
      />
      {draft.target_kind === 'amount' ? (
        <MoneyField
          label="Target profit"
          name="target_profit_cents"
          value={draft.target_profit_cents}
          onChange={set('target_profit_cents')}
        />
      ) : (
        <PercentField
          label="Target profit"
          name="target_profit_basis_points"
          hint="Of the total cost, like the return"
          value={draft.target_profit_basis_points}
          onChange={set('target_profit_basis_points')}
        />
      )}
    </>
  )
}

/**
 * Work out the figures for what is on screen. Each answer is kept with the estimates and bid it
 * was worked out for, and only used while they are still the ones on screen.
 */
function useBidFigures(draft: BidDraft, bidCents: number | null, bidProblem: string): BidFigures {
  const estimates = JSON.stringify(estimatesOf(draft))
  const unreadable = Object.keys(problemsOf(draft)).length > 0 || bidProblem !== ''
  // What is on screen, or null when it cannot be worked out.
  const onScreen = unreadable ? null : JSON.stringify([estimates, bidCents])
  const asked = useDebounced(onScreen, CALCULATE_DELAY_MS)
  const result = useLoad(`bid calculation ${String(asked)}`, () => {
    if (asked === null) return Promise.resolve(null)
    const [askedEstimates, askedBid] = JSON.parse(asked) as [string, number | null]
    return calculateBid(JSON.parse(askedEstimates) as Estimates, askedBid)
  })
  const current = asked === onScreen && onScreen !== null
  const answer = current ? (result.data ?? undefined) : undefined

  // The maximum only depends on the estimates, so it stays while just the bid changes.
  const [kept, setKept] = useState<{ estimates: string; maxBid: MaxBid | null }>()
  if (answer && (kept?.estimates !== estimates || kept.maxBid !== answer.max_bid)) {
    setKept({ estimates, maxBid: answer.max_bid })
  }

  let maxBid: MaxBid | null | undefined
  if (answer) maxBid = answer.max_bid
  else if (!unreadable && kept?.estimates === estimates) maxBid = kept.maxBid
  let atBid: AtBid | null | undefined = null
  if (bidCents !== null) atBid = answer ? answer.at_bid : undefined

  return {
    maxBid,
    atBid,
    error: current ? result.error : null,
    retry: result.reload,
    unreadable,
  }
}

function MaxBidPanel({ figures }: { figures: BidFigures }) {
  const { maxBid } = figures
  let value = '…'
  let note: ReactNode = 'Working it out…'
  let none = false
  if (figures.unreadable) {
    value = '—'
    note = 'An amount cannot be read. Fix it to see the maximum.'
  } else if (maxBid === undefined && figures.error !== null) {
    value = '—'
    note = 'Could not work it out.'
  } else if (maxBid === null) {
    value = '—'
    note = 'Enter the expected sale price to see it.'
  } else if (maxBid?.max_bid_cents === null) {
    value = 'Don’t bid'
    note = 'Even a bid of $0 misses your target profit.'
    none = true
  } else if (maxBid?.max_bid_cents != null && maxBid.at_max_bid) {
    const { profit_cents: profit, return_basis_points: ratio } = maxBid.at_max_bid
    value = formatDollars(maxBid.max_bid_cents)
    note = (
      <>
        Profit <Profit cents={profit} />
        {ratio !== null && `, ${formatPercent(ratio)} of the cost`}
      </>
    )
  }
  return (
    <section className={none ? 'max-bid max-bid--none' : 'max-bid'} aria-label="Maximum bid">
      <p className="max-bid__label" aria-hidden="true">
        Maximum bid
      </p>
      <p className="max-bid__value">{value}</p>
      <p className="max-bid__note">{note}</p>
    </section>
  )
}

/**
 * Whether the current bid is still safe, in words and color, and its expected profit. Only for the
 * bid and estimates on screen: anything else shows as being worked out.
 */
function Verdict({ figures, bidEntered }: { figures: BidFigures; bidEntered: boolean }) {
  const { atBid, maxBid, error } = figures
  if (error !== null) {
    return <ErrorState title="Could not work it out" message={error} onRetry={figures.retry} />
  }
  if (!bidEntered || figures.unreadable) return null
  if (!atBid || maxBid === undefined) {
    return (
      <p className="bid-verdict bid-verdict--working" role="status">
        Working it out…
      </p>
    )
  }
  if (maxBid === null) return null
  const max = maxBid.max_bid_cents
  const over = max === null || atBid.bid_cents > max
  return (
    <>
      <p
        className={over ? 'bid-verdict bid-verdict--over' : 'bid-verdict bid-verdict--ok'}
        role={over ? 'alert' : 'status'}
      >
        <span aria-hidden="true">{over ? '✕ ' : '✓ '}</span>
        {verdictOf(atBid.bid_cents, max)}
      </p>
      <p className="bid-profit">
        Expected profit at {formatMoney(atBid.bid_cents)}: <Profit cents={atBid.profit_cents} />
        {atBid.return_basis_points !== null && ` (${formatPercent(atBid.return_basis_points)})`}
        <span className="bid-profit__fees">
          Auction fees {formatMoney(atBid.auction_fees_cents)}, total cost{' '}
          {formatMoney(atBid.total_cost_cents)}
        </span>
      </p>
    </>
  )
}

function verdictOf(bid: number, max: number | null): string {
  if (max === null) return 'No room for profit. Stop.'
  if (bid > max) return `Over your max by ${formatMoney(bid - max)}. Stop.`
  if (bid < max) return `${formatMoney(max - bid)} below your max`
  return 'At your max. Do not go higher.'
}

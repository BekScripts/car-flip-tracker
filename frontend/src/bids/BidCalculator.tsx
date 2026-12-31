import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { calculateBid, type AtBid, type Estimates, type MaxBid } from '../api/bids.ts'
import { fetchRepairsFigure, type RepairsFigure } from '../api/comparison.ts'
import { useLoad } from '../api/data.ts'
import { MoneyField, PercentField, SelectField } from '../components/fields.tsx'
import { useTryingAgain } from '../components/focus.ts'
import { FormContext } from '../components/form-context.ts'
import { Icon } from '../components/Icon.tsx'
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
  /** After Try again, until the answer is there. */
  tryingAgain: boolean
  /** Some amounts cannot be read, so nothing is worked out or saved. */
  unreadable: boolean
}

const TARGET_FIELDS = ['target_profit_cents', 'target_profit_basis_points']
const FEE_FIELDS = ['auction_fee_basis_points', 'auction_fee_fixed_cents']

// A chevron, pointing down while the fold is closed.
const CHEVRON = 'm6 9 6 6 6-6'

// From $1,000,000 the maximum takes more room than the box has at the size of a smaller one.
const LONG_MAX_BID_CENTS = 100_000_000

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
  const repairsHint = useRepairsHint()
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
          hint={repairsHint}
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
        <FeeAndTargetFold draft={draft} onChange={onChange} />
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
 * The fees and target folded into one line, which opens to change them. It always says what is on
 * screen, saved or not. It starts open when there are no fees and no target, because the maximum
 * is then higher than it may seem. Closing it keeps what was typed, out of the keyboard's way.
 */
function FeeAndTargetFold({ draft, onChange }: { draft: BidDraft; onChange: SetDraft }) {
  const id = useId()
  const [open, setOpen] = useState(
    () =>
      (draft.auction_fee_basis_points ?? 0) === 0 &&
      (draft.auction_fee_fixed_cents ?? 0) === 0 &&
      (targetOf(draft) ?? 0) === 0,
  )
  // An amount that cannot be read is never hidden, so the note about it never points at nothing.
  const unreadable = Object.keys(problemsOf(draft)).some(
    (field) => FEE_FIELDS.includes(field) || TARGET_FIELDS.includes(field),
  )
  if (unreadable && !open) setOpen(true)
  return (
    <div className="bid-fold">
      <button
        type="button"
        className="bid-fold__line"
        aria-expanded={open}
        aria-controls={id}
        aria-disabled={unreadable || undefined}
        onClick={() => {
          if (!unreadable) setOpen(!open)
        }}
      >
        <span>{foldLine(draft)}</span>
        {!unreadable && <Icon path={CHEVRON} />}
      </button>
      <div id={id} className="bid-fold__fields" hidden={!open}>
        <FeeAndTargetFields draft={draft} onChange={onChange} />
      </div>
    </div>
  )
}

/** "Fees 10% + $100.00 · Target 25% of the cost", for what is typed. */
function foldLine(draft: BidDraft): string {
  const problems = Object.keys(problemsOf(draft))
  const percent = draft.auction_fee_basis_points ?? 0
  const fixed = draft.auction_fee_fixed_cents ?? 0
  const parts = [
    ...(percent > 0 ? [formatPercent(percent)] : []),
    ...(fixed > 0 ? [formatMoney(fixed)] : []),
  ]
  let fees = parts.length === 0 ? 'No fees' : `Fees ${parts.join(' + ')}`
  if (problems.some((field) => FEE_FIELDS.includes(field))) fees = 'Fees cannot be read'

  const amount = targetOf(draft) ?? 0
  let target = 'No target'
  if (problems.some((field) => TARGET_FIELDS.includes(field))) target = 'Target cannot be read'
  else if (amount > 0 && draft.target_kind === 'amount') target = `Target ${formatMoney(amount)}`
  else if (amount > 0) target = `Target ${formatPercent(amount)} of the cost`
  return `${fees} · ${target}`
}

/** The target profit of the kind chosen: cents, or basis points of the total cost. */
function targetOf(draft: BidDraft): number | null {
  return draft.target_kind === 'amount'
    ? draft.target_profit_cents
    : draft.target_profit_basis_points
}

/**
 * How far off the earlier repair estimates were, as the hint of the Repairs field. It only informs,
 * and nothing waits for it: while it loads, or when it does not load, there is no hint. Once it has
 * loaded it stays, also when loading it again fails.
 */
function useRepairsHint(): string | undefined {
  const { data } = useLoad('repairs figure', fetchRepairsFigure)
  return data && repairsHintOf(data)
}

/** The figures as the API sends them, in words. Nothing while too few cars count. */
function repairsHintOf({
  average_difference_cents: average,
  share_basis_points: share,
  cars,
}: RepairsFigure): string | undefined {
  if (average === null) return undefined
  const start = `Over ${String(cars)} sold cars, repairs cost`
  if (average === 0) return `${start} as much as estimated on average.`
  // Without a sign, because the words say which way.
  const [more, over] = average > 0 ? ['more', 'over'] : ['less', 'under']
  const ratio = share === null || share === 0 ? '' : ` (${formatPercent(Math.abs(share))} ${over})`
  return `${start} ${formatMoney(Math.abs(average))} ${more} per car than estimated${ratio}.`
}

/**
 * While a new answer is worked out, keeps the room the last one took, so the fields under it do
 * not jump as an estimate is typed. Only its height is kept, never the old answer.
 */
function useSteadyRoom<T extends HTMLElement>(working: boolean) {
  const ref = useRef<T>(null)
  const room = useRef(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    if (working) {
      element.style.minHeight = room.current > 0 ? `${String(room.current)}px` : ''
    } else {
      element.style.minHeight = ''
      room.current = element.offsetHeight
    }
  })
  return ref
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
    tryingAgain: useTryingAgain(result),
    unreadable,
  }
}

function MaxBidPanel({ figures }: { figures: BidFigures }) {
  const { maxBid } = figures
  let value = '…'
  let note: ReactNode = 'Working it out…'
  let none = false
  let long = false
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
    long = maxBid.max_bid_cents >= LONG_MAX_BID_CENTS
    note = (
      <>
        Profit <Profit cents={profit} />
        {ratio !== null && `, ${formatPercent(ratio)} of the cost`}
      </>
    )
  }
  const ref = useSteadyRoom<HTMLElement>(value === '…')
  return (
    <section
      ref={ref}
      className={none ? 'max-bid max-bid--none' : 'max-bid'}
      aria-label="Maximum bid"
    >
      <p className="max-bid__label" aria-hidden="true">
        Maximum bid
      </p>
      <p className={long ? 'max-bid__value max-bid__value--long' : 'max-bid__value'}>{value}</p>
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
  const shown = error === null && bidEntered && !figures.unreadable
  // Without the expected sale price the answer has no figures for the bid: nothing shows then, and
  // the maximum above says what is missing. After Try again it says it is working, bid or not.
  const working = (shown && (atBid === undefined || maxBid === undefined)) || figures.tryingAgain
  const ref = useSteadyRoom<HTMLDivElement>(working)
  let answer: ReactNode = null
  if (error !== null) {
    answer = <ErrorState title="Could not work it out" message={error} onRetry={figures.retry} />
  } else if (working) {
    answer = (
      <p className="bid-verdict bid-verdict--working" role="status" data-loading>
        Working it out…
      </p>
    )
  } else if (shown && atBid && maxBid) {
    const max = maxBid.max_bid_cents
    const over = max === null || atBid.bid_cents > max
    answer = (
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
  return (
    <div ref={ref} className="bid-answer">
      {answer}
    </div>
  )
}

function verdictOf(bid: number, max: number | null): string {
  if (max === null) return 'No room for profit. Stop.'
  if (bid > max) return `Over your max by ${formatMoney(bid - max)}. Stop.`
  if (bid < max) return `${formatMoney(max - bid)} below your max`
  return 'At your max. Do not go higher.'
}

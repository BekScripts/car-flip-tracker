import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { calculateBid, type Calculation, type Estimates } from '../api/bids.ts'
import { useLoad } from '../api/data.ts'
import { MoneyField, PercentField, SelectField } from '../components/fields.tsx'
import { Profit } from '../components/Profit.tsx'
import { ErrorState } from '../components/States.tsx'
import { formatDollars, formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import { useDebounced } from '../useDebounced.ts'
import { estimatesOf, type BidDraft, type TargetKind } from './draft.ts'
import './bids.css'

// Long enough to skip the keys in between, short enough to feel live.
const CALCULATE_DELAY_MS = 250

const TARGET_KINDS: readonly { value: TargetKind; label: string }[] = [
  { value: 'amount', label: 'An amount' },
  { value: 'percent', label: 'A percentage of the total cost' },
]

type SetDraft = Dispatch<SetStateAction<BidDraft>>

/**
 * The maximum bid, what the current bid would lead to, and the estimates behind them. The server
 * does every calculation. The children get the latest one, for buttons that use it.
 */
export function BidCalculator({
  draft,
  onChange,
  children,
}: {
  draft: BidDraft
  onChange: SetDraft
  children?: (calculation: Calculation | undefined) => ReactNode
}) {
  const [bid, setBid] = useState<number | null>(null)
  const { calculation, error } = useCalculation(estimatesOf(draft), bid)
  const set =
    <K extends keyof BidDraft>(field: K) =>
    (value: BidDraft[K]) => {
      onChange((previous) => ({ ...previous, [field]: value }))
    }

  return (
    <div className="bid-calculator">
      <MaxBid calculation={calculation} />
      <div className="bid-now">
        <MoneyField label="Current bid" name="bid_cents" value={bid} onChange={setBid} />
      </div>
      {bid !== null && <Verdict calculation={calculation} />}
      {error !== null && <ErrorState title="Could not work it out" message={error} />}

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
      {children?.(calculation)}
    </div>
  )
}

/** The auction fees and the target profit: what estimates and the user's defaults share. */
export function FeeAndTargetFields({ draft, onChange }: { draft: BidDraft; onChange: SetDraft }) {
  const set =
    <K extends keyof BidDraft>(field: K) =>
    (value: BidDraft[K]) => {
      onChange((previous) => ({ ...previous, [field]: value }))
    }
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
          if (kind !== null) set('target_kind')(kind)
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

/** The latest calculation. The last one stays while the next loads, so the numbers never flash. */
function useCalculation(estimates: Estimates, bidCents: number | null) {
  const input = useDebounced(JSON.stringify({ estimates, bidCents }), CALCULATE_DELAY_MS)
  const result = useLoad(`bid calculation ${input}`, () => {
    const parsed = JSON.parse(input) as { estimates: Estimates; bidCents: number | null }
    return calculateBid(parsed.estimates, parsed.bidCents)
  })
  const [shown, setShown] = useState<Calculation>()
  if (result.data !== undefined && result.data !== shown) setShown(result.data)
  return { calculation: result.data ?? shown, error: result.error }
}

function MaxBid({ calculation }: { calculation: Calculation | undefined }) {
  const maxBid = calculation?.max_bid
  let value = '…'
  let note: ReactNode = 'Working it out'
  let none = false
  if (calculation && !maxBid) {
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

/** Whether the current bid is still safe, in words and color, and its expected profit. */
function Verdict({ calculation }: { calculation: Calculation | undefined }) {
  const atBid = calculation?.at_bid
  const maxBid = calculation?.max_bid
  if (!atBid || !maxBid) return null
  const max = maxBid.max_bid_cents
  const over = max === null || atBid.bid_cents > max
  const message = verdictOf(atBid.bid_cents, max)
  return (
    <>
      <p
        className={over ? 'bid-verdict bid-verdict--over' : 'bid-verdict bid-verdict--ok'}
        role={over ? 'alert' : 'status'}
      >
        <span aria-hidden="true">{over ? '✕ ' : '✓ '}</span>
        {message}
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

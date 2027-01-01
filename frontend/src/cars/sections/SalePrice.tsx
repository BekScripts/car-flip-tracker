import { useLayoutEffect, useRef, useState } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { useLoad, type Loaded } from '../../api/data.ts'
import { fetchSaleToday } from '../../api/offers.ts'
import type { SaleAt, SaleFigures } from '../../api/sales.ts'
import { MoneyField } from '../../components/fields.tsx'
import { useTryingAgain } from '../../components/focus.ts'
import { FormContext } from '../../components/form-context.ts'
import { Ledger, LedgerRow } from '../../components/Ledger.tsx'
import { Profit } from '../../components/Profit.tsx'
import { ErrorState } from '../../components/States.tsx'
import { ESTIMATES_NOTE } from '../../domain/loans.ts'
import { formatMoney } from '../../format/money.ts'
import { formatPercent } from '../../format/percent.ts'
import { useDebounced } from '../../useDebounced.ts'

// Long enough to skip the keys in between, short enough to feel live.
const FIGURES_DELAY_MS = 250

/**
 * Type a price and see what a sale at it would bring today, worked out by the API. Only ever the
 * answer for the price on screen: while it is worked out, or when that fails, there are no figures.
 * The answer for the asking price is the one the page loads, so it is the one at the top too. Any
 * other price asks for its own.
 */
export function SalePrice({
  car,
  atAsking,
}: {
  car: CarDetail
  atAsking: Loaded<SaleAt | { refusal: string }>
}) {
  // Null until something is typed. Until then it is the asking price, also when that changes.
  const [typed, setTyped] = useState<{ cents: number | null; problem: string } | null>(null)
  const { cents: price, problem } = typed ?? { cents: car.asking_price_cents, problem: '' }
  const isAsking = price !== null && price === car.asking_price_cents
  const resting = useDebounced(price, FIGURES_DELAY_MS)
  // Nothing while it is being typed, and never for the asking price.
  const asked = isAsking || resting !== price ? null : price
  const typedSale = useLoad(
    asked === null ? 'no sale' : `sale of car ${String(car.id)} today at ${String(asked)}`,
    (signal) =>
      asked === null ? Promise.resolve(null) : fetchSaleToday(car.id, asked, signal),
  )
  const sale = isAsking ? atAsking : typedSale
  const tryingAgain = useTryingAgain(sale)
  const settled = (isAsking || asked === price) && !tryingAgain
  const failed = price !== null && settled && sale.error !== null
  const answer = settled && !failed ? sale.data : undefined
  const box = useKeptHeight(price !== null, Boolean(answer))

  let content
  if (price === null) {
    content = (
      <p className="sale-price__words">
        {problem === ''
          ? 'Type a price to see the profit, the return and the cash left.'
          : 'The price cannot be read. Fix it to see the profit, the return and the cash left.'}
      </p>
    )
  } else if (failed) {
    content = null
  } else if (!answer) {
    content = (
      <p className="sale-price__words" data-loading>
        Working it out…
      </p>
    )
  } else if ('refusal' in answer) {
    content = <p className="sale-price__words">{answer.refusal}</p>
  } else {
    content = <Answer sale={answer} />
  }
  return (
    <>
      <FormContext value={{ saving: false, errors: problem === '' ? {} : { price_cents: problem } }}>
        <MoneyField
          label="If it sells for"
          name="price_cents"
          value={price}
          onChange={(cents, unreadable) => {
            setTyped({ cents, problem: unreadable })
          }}
        />
      </FormContext>
      <div ref={box} className="sale-price">
        <div className="sale-price__answer" aria-live="polite">
          {content}
        </div>
        {failed && sale.error !== null && (
          <ErrorState
            title="Could not work out a sale at this price"
            message={sale.error}
            onRetry={sale.reload}
          />
        )}
      </div>
    </>
  )
}

// Four rows of a Ledger, with the lines between and around them.
const FOUR_ROWS = 'calc(11rem + 5px)'

/**
 * While an answer is worked out, the place is as tall as the last one was, or as four rows before
 * the first one, so that what is under it does not jump.
 */
function useKeptHeight(keep: boolean, answered: boolean) {
  const box = useRef<HTMLDivElement>(null)
  const height = useRef(FOUR_ROWS)
  useLayoutEffect(() => {
    const element = box.current
    if (element === null) return
    element.style.minHeight = keep && !answered ? height.current : ''
    if (answered) height.current = `${String(element.offsetHeight)}px`
  })
  return box
}

function Answer({ sale }: { sale: SaleAt }) {
  const { profit_cents: profit, return_basis_points: percent } = sale
  return (
    <>
      <Ledger>
        <LedgerRow label={profit < 0 ? 'Loss' : 'Profit'}>
          <Profit cents={profit} />
        </LedgerRow>
        <LedgerRow label="Return">{percent === null ? null : formatPercent(percent)}</LedgerRow>
        <LedgerRow label="Cash left">{formatMoney(sale.cash_left_cents)}</LedgerRow>
        <LedgerRow label="Break-even price">{formatMoney(sale.break_even_cents)}</LedgerRow>
      </Ledger>
      {sale.loan_payoff_cents > 0 && <LoanNote sale={sale} />}
    </>
  )
}

/**
 * What the figures say about the car's loans. On a loan shared by several cars, paying it off can
 * change them by a cent or two. Then one more line has the API's figures for that. See "Offers" in
 * docs/domain.md.
 */
function LoanNote({ sale }: { sale: SaleAt }) {
  const payoff = <strong className="sale-price__amount">{formatMoney(sale.loan_payoff_cents)}</strong>
  const { with_payoff: paidOff } = sale
  let words
  if (paidOff === null) {
    words = (
      <>
        This car’s loans cannot be paid off today. What it owes on them, {payoff}, is already off the
        cash left.
      </>
    )
  } else if (sameFigures(sale, paidOff)) {
    words = <>These figures are with this car’s loans paid off. That takes {payoff} today.</>
  } else {
    const { profit_cents: profit, return_basis_points: percent, cash_left_cents: cash } = paidOff
    words = (
      <>
        Paying off this car’s loans takes {payoff} today. With them paid off:{' '}
        <span className="sale-price__amount">
          <Profit cents={profit} word />
        </span>
        , {percent !== null && <>return {formatPercent(percent)}, </>}cash left{' '}
        <span className="sale-price__amount">{formatMoney(cash)}</span>.
      </>
    )
  }
  return (
    <p className="sale-price__loan">
      {words} {ESTIMATES_NOTE}
    </p>
  )
}

function sameFigures(one: SaleFigures, other: SaleFigures) {
  return (
    one.profit_cents === other.profit_cents &&
    one.return_basis_points === other.return_basis_points &&
    one.cash_left_cents === other.cash_left_cents
  )
}

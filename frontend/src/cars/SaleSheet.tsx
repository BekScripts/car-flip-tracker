import { useState } from 'react'
import type { CarDetail } from '../api/cars.ts'
import { save, useFormStart, useLoad, type Loaded } from '../api/data.ts'
import { fetchExpenses } from '../api/expenses.ts'
import type { Offer, OfferList } from '../api/offers.ts'
import { fetchResults, type Results } from '../api/results.ts'
import {
  fetchPayoffs,
  fetchSaleAt,
  recordSale,
  updateSale,
  type PayoffList,
  type PlannedSale,
  type SaleFigures,
} from '../api/sales.ts'
import { Day } from '../components/Details.tsx'
import { CheckboxField, DateField, MoneyField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { Profit } from '../components/Profit.tsx'
import { useOwnClose } from '../components/own-sheet.ts'
import { Sheet } from '../components/Sheet.tsx'
import { ErrorState, SheetForm, SheetWaiting } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { laterOverpaidWarning, payoffChanges, payoffsText } from '../domain/loans.ts'
import { returnBasisPoints } from '../domain/results.ts'
import { formatDate, today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import { useDebounced } from '../useDebounced.ts'

// Long enough to skip the keys in between, short enough to feel live.
const FIGURES_DELAY_MS = 250

/**
 * Sell a car, or edit the sale of a sold one. Shows the profit for the price typed. Accepting an
 * offer starts it with the offer's amount and buyer. The offer itself never changes.
 */
export function SaleSheet({
  loaded,
  accept,
  onClose,
}: {
  loaded: Loaded<CarDetail>
  accept?: { id: number; offers: Loaded<OfferList> }
  onClose: () => void
}) {
  const car = useFormStart(loaded)
  const sold = (car ?? loaded.data)?.stage === 'sold'
  let form
  if (car === undefined) {
    form = <SheetWaiting result={loaded} />
  } else if (accept === undefined) {
    form = <SaleForm car={car} onClose={onClose} />
  } else {
    form = (
      <SheetForm
        result={accept.offers}
        find={({ offers }) => offers.find(({ id }) => id === accept.id)}
        gone="This offer is not there any more."
      >
        {(offer) => <SaleForm car={car} offer={offer} onClose={onClose} />}
      </SheetForm>
    )
  }
  return (
    <Sheet title={sold ? 'Edit sale' : 'Mark as sold'} onClose={onClose}>
      {form}
    </Sheet>
  )
}

function SaleForm({
  car,
  offer,
  onClose,
}: {
  car: CarDetail
  offer?: Offer
  onClose: () => void
}) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const editing = car.stage === 'sold'
  const [price, setPrice] = useState<number | null>(offer?.amount_cents ?? car.sale_price_cents)
  const [date, setDate] = useState<string | null>(car.sale_date ?? today())
  const [buyer, setBuyer] = useState(offer?.buyer_name ?? car.buyer_name ?? '')
  const [fees, setFees] = useState<number | null>(null)
  const [feesProblem, setFeesProblem] = useState('')
  const [payOff, setPayOff] = useState(true)
  // Only for editing: the figures of a new sale come from the API.
  const results = useLoad(
    editing ? `results ${String(car.id)}` : 'no results',
    (signal) => (editing ? fetchResults(car.id, signal) : Promise.resolve(null)),
  )
  // Whether the car owes on a loan, so the sale can pay it off. A sold car's sale is only edited.
  const now = today()
  const owed = useLoad(
    editing ? 'no payoffs' : `payoffs of car ${String(car.id)} on ${now}`,
    (signal) => (editing ? Promise.resolve(null) : fetchPayoffs(car.id, now, signal)),
  )
  // Only paid off when the switch was shown and left on. So a sale is not saved before the check
  // is done, or a car with a loan could be sold without the owner seeing the switch.
  const owesOnLoan = (owed.data?.payoffs.length ?? 0) > 0
  const loansChecked = editing || owed.data !== undefined
  const payOffLoans = owesOnLoan && payOff
  const checkFailed =
    owed.error === null
      ? null
      : `${owed.error.replace(/\.?$/, '.')} The sale can be saved once they are checked.`

  async function submit() {
    const sale = { sale_price_cents: price, sale_date: date, buyer_name: buyer }
    if (editing) {
      const updated = await save(() => updateSale(car.id, sale))
      close()
      const changes = payoffChanges({
        moved: updated.moved_payoffs,
        deleted: updated.deleted_payoffs,
        kept: updated.kept_payoffs,
      })
      showToast(changes ? `Sale saved. ${changes}` : 'Sale saved', { stays: changes !== '' })
      return
    }
    if (!loansChecked) {
      throw new Error('This car’s loans are not checked yet, so the sale is not saved.')
    }
    await save(() =>
      recordSale(car.id, {
        ...sale,
        selling_fees_cents: fees,
        pay_off_loans: payOffLoans,
      }),
    )
    close()
    showToast('Marked as sold')
  }

  return (
    <Form onSubmit={submit}>
      <MoneyField
        label="Sale price"
        name="sale_price_cents"
        hint="Leave out sales tax and tag or title money collected for the state."
        value={price}
        onChange={setPrice}
        required
      />
      {editing && price !== null && <Estimate priceCents={price} results={results} />}
      {!editing && (
        <SaleOutcome
          carId={car.id}
          priceCents={price}
          date={date}
          feesCents={feesProblem === '' ? (fees ?? 0) : null}
          // Undefined until the car's loans are checked, as the switch is not there yet.
          payOffLoans={loansChecked ? payOffLoans : undefined}
        />
      )}
      <DateField label="Sale date" name="sale_date" value={date} onChange={setDate} required />
      <TextField
        label="Buyer"
        name="buyer_name"
        autoCapitalize="words"
        value={buyer}
        onChange={setBuyer}
      />
      {!editing && (
        <SellingFeesField
          carId={car.id}
          value={fees}
          onChange={(value, problem) => {
            setFees(value)
            setFeesProblem(problem)
          }}
        />
      )}
      {!loansChecked &&
        (checkFailed === null ? (
          <p className="loan-note" role="status" data-loading>
            Checking this car’s loans…
          </p>
        ) : (
          <ErrorState
            title="Could not check this car’s loans"
            message={checkFailed}
            onRetry={owed.reload}
          />
        ))}
      {owesOnLoan && (
        <LoanPayoff carId={car.id} date={date} payOff={payOff} onPayOffChange={setPayOff} />
      )}
      <SubmitButton disabled={!loansChecked}>{editing ? 'Save' : 'Mark as sold'}</SubmitButton>
    </Form>
  )
}

/** Selling fees are saved as an expense, which stays when the sale is undone. */
function SellingFeesField({
  carId,
  value,
  onChange,
}: {
  carId: number
  value: number | null
  onChange: (value: number | null, problem: string) => void
}) {
  // The same key as the Costs section, so both show the same expenses.
  const expenses = useLoad(`expenses of car ${String(carId)}`, (signal) =>
    fetchExpenses(carId, signal),
  )
  // So selling again after an undo does not count them twice.
  const recorded =
    expenses.data?.categories.find(({ category }) => category === 'selling_fees')?.total_cents ?? 0
  return (
    <MoneyField
      label="Selling fees"
      name="selling_fees_cents"
      hint={
        recorded > 0
          ? `${formatMoney(recorded)} in selling fees is already recorded and counted in the cost. Add only new ones.`
          : 'Saved as an expense.'
      }
      value={value}
      onChange={onChange}
    />
  )
}

/**
 * What the result will say once the sale is recorded, worked out by the API. Only ever the answer
 * for the price, date, fees and payoff on screen: while it is worked out, or when that fails, there
 * are no figures. The place keeps its height, so the fields under it do not jump.
 */
function SaleOutcome({
  carId,
  priceCents,
  date,
  feesCents,
  payOffLoans,
}: {
  carId: number
  priceCents: number | null
  date: string | null
  /** Null while what is typed cannot be read. */
  feesCents: number | null
  payOffLoans: boolean | undefined
}) {
  // What is on screen, or null when it cannot be worked out.
  const onScreen =
    priceCents === null || date === null || feesCents === null
      ? null
      : JSON.stringify({ price_cents: priceCents, date, selling_fees_cents: feesCents })
  const asked = useDebounced(onScreen, FIGURES_DELAY_MS)
  const answer = useLoad(`sale of car ${String(carId)} at ${String(asked)}`, (signal) =>
    asked === null
      ? Promise.resolve(null)
      : fetchSaleAt(carId, JSON.parse(asked) as PlannedSale, signal),
  )
  let content
  if (priceCents === null) {
    content = null
  } else if (date === null) {
    content = 'Fill in the sale date to see the profit and cash left.'
  } else if (feesCents === null) {
    content = 'The selling fees cannot be read. Fix them to see the profit and cash left.'
  } else if (payOffLoans === undefined) {
    content = 'The profit and cash left show once this car’s loans are checked.'
  } else if (asked === onScreen && answer.error !== null) {
    content = 'Could not work out the profit and cash left. They are worked out again when you save.'
  } else if (asked !== onScreen || !answer.data || answer.loading) {
    content = 'Working it out…'
  } else if (!payOffLoans || answer.data.loan_payoff_cents === 0) {
    content = <Figures figures={answer.data} />
  } else if (answer.data.with_payoff === null) {
    content = (
      <>
        This car’s loan cannot be paid off on <Day>{formatDate(date)}</Day>. Change the sale date, or
        leave the payoff off.
      </>
    )
  } else {
    content = <Figures figures={answer.data.with_payoff} />
  }
  return (
    <p className="sale-outcome" aria-live="polite">
      {content}
    </p>
  )
}

function Figures({ figures }: { figures: SaleFigures }) {
  const { profit_cents: profit, return_basis_points: percent, cash_left_cents: cash } = figures
  return (
    <>
      <span className="sale-outcome__figure">
        <Profit cents={profit} word />
      </span>
      {percent !== null && (
        <span className="sale-outcome__return">Return {formatPercent(percent)}</span>
      )}
      <span className="sale-outcome__figure">Cash left {formatMoney(cash)}</span>
    </>
  )
}

/**
 * Pay off the car's loans from the sale, on by default. Only for a car that owes on a loan. The
 * payoff is only ever shown for the date on screen.
 */
function LoanPayoff({
  carId,
  date,
  payOff,
  onPayOffChange,
}: {
  carId: number
  date: string | null
  payOff: boolean
  onPayOffChange: (payOff: boolean) => void
}) {
  return (
    <>
      <CheckboxField
        label="Pay off this car’s loan from the sale"
        name="pay_off_loans"
        hint="Recorded as a payment to the lender, dated the sale date."
        checked={payOff}
        onChange={onPayOffChange}
      />
      {payOff ? (
        date !== null && <PayoffOn carId={carId} date={date} />
      ) : (
        <p className="sale-estimate__cost">
          The loan stays open and keeps gathering interest until it is paid off.
        </p>
      )}
    </>
  )
}

function PayoffOn({ carId, date }: { carId: number; date: string }) {
  const payoffs = useLoad(`payoffs of car ${String(carId)} on ${date}`, (signal) =>
    fetchPayoffs(carId, date, signal),
  )
  // Never an amount from another date: while it is worked out, or when that fails, none at all.
  const list: PayoffList | undefined = payoffs.data?.date === date ? payoffs.data : undefined
  let text
  if (payoffs.error !== null) {
    text = 'Could not work out the payoff. It is worked out again when you save.'
  } else if (!list || payoffs.loading) {
    text = `Working out the payoff on ${formatDate(date)}…`
  } else if (list.payoffs.length === 0) {
    text = `Nothing is owed on ${formatDate(date)}.`
  } else {
    text = `Payoff on ${formatDate(date)}: ${payoffsText(list.payoffs)}.`
  }
  const ready = list && payoffs.error === null && !payoffs.loading
  // A sale dated before payments already recorded, such as one recorded a few days late.
  const warning = ready ? laterOverpaidWarning(list.payoffs, date) : null
  return (
    <>
      <p className="sale-estimate" aria-live="polite">
        <span className="sale-estimate__cost">{text}</span>
      </p>
      {warning !== null && (
        <p className="sale-warning" role="alert">
          {warning}
        </p>
      )}
    </>
  )
}

/**
 * The profit and return of a sale being edited, at the typed price. The API works out the final
 * figures on saving.
 */
function Estimate({ priceCents, results }: { priceCents: number; results: Loaded<Results | null> }) {
  if (results.error !== null) {
    return (
      <p className="sale-estimate" aria-live="polite">
        <span className="sale-estimate__cost">
          Could not work out the profit. It is worked out again when you save.
        </span>
      </p>
    )
  }
  if (!results.data) return null
  const costCents = results.data.total_cost_cents
  const profit = priceCents - costCents
  const percent = returnBasisPoints(profit, costCents)
  return (
    <p className="sale-estimate" aria-live="polite">
      {profit < 0 ? 'Loss' : 'Profit'} <Profit cents={profit} />
      {percent !== null && <span>, return {formatPercent(percent)}</span>}
      <span className="sale-estimate__cost">on a total cost of {formatMoney(costCents)}</span>
    </p>
  )
}

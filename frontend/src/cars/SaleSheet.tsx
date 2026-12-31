import { useState } from 'react'
import type { CarDetail } from '../api/cars.ts'
import { useLoad, save } from '../api/data.ts'
import { fetchExpenses } from '../api/expenses.ts'
import { fetchResults } from '../api/results.ts'
import { fetchPayoffs, recordSale, updateSale, type PayoffList } from '../api/sales.ts'
import { CheckboxField, DateField, MoneyField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { Profit } from '../components/Profit.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { ErrorState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { laterOverpaidWarning, payoffChanges, payoffsText } from '../domain/loans.ts'
import { returnBasisPoints } from '../domain/results.ts'
import { formatDate, today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'

/** Sell a car, or edit the sale of a sold one. Shows the profit as the price is typed. */
export function SaleSheet({ car, onClose }: { car: CarDetail; onClose: () => void }) {
  const showToast = useToast()
  const editing = car.stage === 'sold'
  const [price, setPrice] = useState<number | null>(car.sale_price_cents)
  const [date, setDate] = useState<string | null>(car.sale_date ?? today())
  const [buyer, setBuyer] = useState(car.buyer_name ?? '')
  const [fees, setFees] = useState<number | null>(null)
  const [payOff, setPayOff] = useState(true)
  const results = useLoad(`results ${String(car.id)}`, (signal) => fetchResults(car.id, signal))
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
  const checkFailed =
    owed.error === null
      ? null
      : `${owed.error.replace(/\.?$/, '.')} The sale can be saved once they are checked.`

  async function submit() {
    const sale = { sale_price_cents: price, sale_date: date, buyer_name: buyer }
    if (editing) {
      const updated = await save(() => updateSale(car.id, sale))
      onClose()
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
        pay_off_loans: owesOnLoan && payOff,
      }),
    )
    onClose()
    showToast('Marked as sold')
  }

  return (
    <Sheet title={editing ? 'Edit sale' : 'Mark as sold'} onClose={onClose}>
      <Form onSubmit={submit}>
        <MoneyField
          label="Sale price"
          name="sale_price_cents"
          hint="Leave out sales tax and tag or title money collected for the state."
          value={price}
          onChange={setPrice}
          required
        />
        {results.data && price !== null && (
          <Estimate
            priceCents={price}
            costCents={results.data.total_cost_cents + (editing ? 0 : (fees ?? 0))}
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
        {!editing && <SellingFeesField carId={car.id} value={fees} onChange={setFees} />}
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
          <LoanPayoff
            carId={car.id}
            date={date}
            priceCents={price}
            feesCents={fees ?? 0}
            payOff={payOff}
            onPayOffChange={setPayOff}
          />
        )}
        <SubmitButton disabled={!loansChecked}>{editing ? 'Save' : 'Mark as sold'}</SubmitButton>
      </Form>
    </Sheet>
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
  onChange: (value: number | null) => void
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
 * Pay off the car's loans from the sale, on by default, and the cash that leaves. Only for a car
 * that owes on a loan. The payoff is only ever shown for the date on screen.
 */
function LoanPayoff({
  carId,
  date,
  priceCents,
  feesCents,
  payOff,
  onPayOffChange,
}: {
  carId: number
  date: string | null
  priceCents: number | null
  feesCents: number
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
        date !== null && (
          <PayoffOn carId={carId} date={date} priceCents={priceCents} feesCents={feesCents} />
        )
      ) : (
        <p className="sale-estimate__cost">
          The loan stays open and keeps gathering interest until it is paid off.
        </p>
      )}
    </>
  )
}

function PayoffOn({
  carId,
  date,
  priceCents,
  feesCents,
}: {
  carId: number
  date: string
  priceCents: number | null
  feesCents: number
}) {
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
        {ready && priceCents !== null && (
          <span className="sale-estimate__cash">
            Cash left {formatMoney(priceCents - feesCents - list.total_cents)}
          </span>
        )}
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

/** The profit and return at the typed price. The API works out the final figures on saving. */
function Estimate({ priceCents, costCents }: { priceCents: number; costCents: number }) {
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

import { useState } from 'react'
import type { CarDetail } from '../api/cars.ts'
import { useLoad, save } from '../api/data.ts'
import { fetchExpenses } from '../api/expenses.ts'
import { fetchResults } from '../api/results.ts'
import { recordSale, updateSale } from '../api/sales.ts'
import { DateField, MoneyField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { Profit } from '../components/Profit.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { useToast } from '../components/toast.ts'
import { returnBasisPoints } from '../domain/results.ts'
import { today } from '../format/date.ts'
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
  const results = useLoad(`results ${String(car.id)}`, (signal) => fetchResults(car.id, signal))

  async function submit() {
    const sale = { sale_price_cents: price, sale_date: date, buyer_name: buyer }
    if (editing) await save(() => updateSale(car.id, sale))
    else await save(() => recordSale(car.id, { ...sale, selling_fees_cents: fees }))
    onClose()
    showToast(editing ? 'Sale saved' : 'Marked as sold')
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
        <SubmitButton>{editing ? 'Save' : 'Mark as sold'}</SubmitButton>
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

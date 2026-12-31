import { useState } from 'react'
import { save, type Loaded } from '../api/data.ts'
import {
  createPayment,
  deletePayment,
  updatePayment,
  type LoanDetail,
  type Payment,
  type PaymentInput,
} from '../api/loans.ts'
import { Button } from '../components/Button.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { Day } from '../components/Details.tsx'
import { DateField, MoneyField, SelectField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { useOwnClose } from '../components/own-sheet.ts'
import { Sheet } from '../components/Sheet.tsx'
import { SheetForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { carName } from '../domain/cars.ts'
import { dueNow } from '../domain/loans.ts'
import { formatDate, today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'

const FOR_HINT =
  'A payment for one car, such as paying off its share when it sells, goes to that car only.'

/** Record a payment, with what is due and today's date filled in, or edit or delete one. */
export function PaymentSheet({
  loan: loaded,
  paymentId,
  onClose,
  onDeleted,
}: {
  loan: Loaded<LoanDetail>
  /** The payment to edit. Without it, the sheet records one. */
  paymentId?: number
  onClose: () => void
  /** Closes the sheet once the payment is deleted. Its row goes, so the focus needs a new place. */
  onDeleted: () => void
}) {
  return (
    <Sheet title={paymentId === undefined ? 'Record payment' : 'Edit payment'} onClose={onClose}>
      {/* A new payment waits too, because it starts from what is due. */}
      <SheetForm
        result={loaded}
        find={(loan) => {
          if (paymentId === undefined) return { loan }
          const payment = loan.payments.find(({ id }) => id === paymentId)
          return payment && { loan, payment }
        }}
        gone="This payment is not there any more."
      >
        {(start) => <PaymentForm {...start} onClose={onClose} onDeleted={onDeleted} />}
      </SheetForm>
    </Sheet>
  )
}

function PaymentForm({
  loan,
  payment,
  onClose,
  onDeleted,
}: {
  loan: LoanDetail
  payment?: Payment
  onClose: () => void
  onDeleted: () => void
}) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const deleted = useOwnClose(onDeleted)
  const [draft, setDraft] = useState<PaymentInput>(
    payment
      ? {
          date: payment.date,
          amount_cents: payment.amount_cents,
          car_id: payment.car_id,
          notes: payment.notes ?? '',
        }
      : { date: today(), amount_cents: dueNow(loan), car_id: null, notes: '' },
  )
  const [deleting, setDeleting] = useState(false)
  const set =
    <K extends keyof PaymentInput>(field: K) =>
    (value: PaymentInput[K]) => {
      setDraft((previous) => ({ ...previous, [field]: value }))
    }

  async function submit() {
    const saved = await save(() =>
      payment ? updatePayment(payment.id, draft) : createPayment(loan.id, draft),
    )
    close()
    const done = payment ? 'Saved the payment' : `Recorded ${formatMoney(saved.amount_cents)}`
    showToast(saved.warning ? `${done}. ${saved.warning}` : done, { stays: Boolean(saved.warning) })
  }

  // A payoff recorded with a sale stays with its car.
  const choosesCar = loan.shares.length > 1 && !payment?.with_sale
  return (
    <>
      <Form onSubmit={submit}>
        <MoneyField
          label="Amount"
          name="amount_cents"
          hint={payment ? undefined : 'What is due now is filled in.'}
          value={draft.amount_cents}
          onChange={set('amount_cents')}
          required
        />
        <DateField
          label="Date paid"
          name="date"
          value={draft.date}
          onChange={set('date')}
          required
        />
        {choosesCar && (
          <SelectField
            label="For"
            name="car_id"
            hint={FOR_HINT}
            value={draft.car_id === null ? 'loan' : String(draft.car_id)}
            onChange={(value) => {
              set('car_id')(value === null || value === 'loan' ? null : Number(value))
            }}
            options={[
              { value: 'loan', label: 'The whole loan' },
              ...loan.shares.map((share) => ({
                value: String(share.car.id),
                label: `${carName(share.car)} only`,
              })),
            ]}
            required
          />
        )}
        {payment?.with_sale && (
          <p className="loan-note">
            Recorded with the car’s sale. If you change its date or amount, such as to the
            lender’s figure, a new sale date leaves it as it is.
          </p>
        )}
        <TextField label="Notes" name="notes" value={draft.notes} onChange={set('notes')} />
        <SubmitButton>{payment ? 'Save' : 'Record payment'}</SubmitButton>
      </Form>
      {payment && (
        <Button
          variant="danger"
          onClick={() => {
            setDeleting(true)
          }}
        >
          Delete payment
        </Button>
      )}
      {payment && deleting && (
        <ConfirmDialog
          title="Delete this payment?"
          confirmLabel="Delete payment"
          danger
          onCancel={() => {
            setDeleting(false)
          }}
          onConfirm={async () => {
            await save(() => deletePayment(payment.id))
            deleted()
            showToast(`Deleted the payment of ${formatMoney(payment.amount_cents)}`)
          }}
        >
          <p>
            {formatMoney(payment.amount_cents)} paid on <Day>{formatDate(payment.date)}</Day>. Every later
            payment is split again.
          </p>
        </ConfirmDialog>
      )}
    </>
  )
}

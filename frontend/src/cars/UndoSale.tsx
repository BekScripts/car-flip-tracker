import type { CarDetail } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { fetchCarLoans } from '../api/loans.ts'
import { undoSale } from '../api/sales.ts'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { useToast } from '../components/toast.ts'
import { payoffsText } from '../domain/loans.ts'

/** Move a sold car back to listed, after naming what that clears and deletes. */
export function UndoSale({ car, onClose }: { car: CarDetail; onClose: () => void }) {
  const showToast = useToast()
  return (
    <ConfirmDialog
      title="Undo this sale?"
      confirmLabel="Undo sale"
      onCancel={onClose}
      onConfirm={async () => {
        const undone = await save(() => undoSale(car.id))
        onClose()
        const deleted = undone.deleted_payoffs
        showToast(
          deleted.length > 0
            ? `Sale undone. Deleted the loan payoff of ${payoffsText(deleted)}.`
            : 'Sale undone',
          { stays: deleted.length > 0 },
        )
      }}
    >
      <p>
        The car goes back to listed, and its sale price, date and buyer are cleared. Its expenses
        stay, selling fees included.
      </p>
      <PayoffsDeletedWithUndo carId={car.id} />
    </ConfirmDialog>
  )
}

/** The loan payoffs recorded with the sale, which undoing it deletes. */
function PayoffsDeletedWithUndo({ carId }: { carId: number }) {
  const loans = useLoad(`loans of car ${String(carId)}`, (signal) => fetchCarLoans(carId, signal))
  if (loans.error !== null) {
    return <p>Could not check for loan payoffs recorded with the sale. Undoing deletes them too.</p>
  }
  if (!loans.data || loans.loading) return <p>Checking for loan payoffs…</p>
  const payoffs = loans.data.flatMap((loan) =>
    loan.payments
      .filter((payment) => payment.with_sale && payment.car_id === carId)
      .map((payment) => ({
        loan_id: loan.id,
        lender: loan.lender,
        amount_cents: payment.amount_cents,
      })),
  )
  if (payoffs.length === 0) return null
  return (
    <p>
      The loan {payoffs.length === 1 ? 'payoff' : 'payoffs'} recorded with the sale{' '}
      {payoffs.length === 1 ? 'is' : 'are'} deleted too: {payoffsText(payoffs)}. The car’s share
      is owed again and gathers interest.
    </p>
  )
}

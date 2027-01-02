import { useState } from 'react'
import { undoWin, type CarDetail } from '../api/cars.ts'
import { save } from '../api/data.ts'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { Day } from '../components/Details.tsx'
import { useToast } from '../components/toast.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'

/** Move a car won by mistake back to bidding, after naming everything it removes. */
export function UndoWin({ car, onClose }: { car: CarDetail; onClose: () => void }) {
  const showToast = useToast()
  // A won car always has its purchase: the database checks it. When the win is undone on another
  // device meanwhile, the question stays as it was, and the API says why it cannot be done again.
  const [won, setWon] = useState(car)
  if (car !== won && car.purchase_date !== null) setWon(car)
  const {
    purchase_price_cents: price,
    purchase_date: bought,
    pickup_deadline: pickup,
    listed_date: listed,
  } = won
  if (price === null || bought === null) return null
  return (
    <ConfirmDialog
      title="Undo the win?"
      confirmLabel="Undo the win"
      onCancel={onClose}
      onConfirm={async () => {
        await save(() => undoWin(car.id))
        onClose()
        showToast('Win undone. Back to bidding.')
      }}
    >
      <p>
        The car goes back to bidding. This removes its purchase price of {formatMoney(price)}
        {pickup === null && listed === null ? ' and ' : ', '}purchase date of{' '}
        <Day>{formatDate(bought)}</Day>
        {pickup !== null && (
          <>
            {listed === null ? ' and ' : ', '}pickup deadline of <Day>{formatDate(pickup)}</Day>
          </>
        )}
        {listed !== null && (
          <>
            {' '}
            and listed date of <Day>{formatDate(listed)}</Day>
          </>
        )}
        . Its other details stay, including the max bid.
      </p>
    </ConfirmDialog>
  )
}

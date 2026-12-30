import { useState } from 'react'
import { undoWin, type CarDetail } from '../../api/cars.ts'
import { save } from '../../api/data.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { useToast } from '../../components/toast.ts'
import { movesFrom, WORKING_STAGES, type Stage } from '../../domain/stages.ts'
import { formatDate } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'
import { MoveSheet } from '../MoveSheet.tsx'
import { SaleSheet } from '../SaleSheet.tsx'

/** The usual next step from each stage. Listed cars wait for a sale, which has its own sheet. */
const NEXT: Partial<Record<Stage, { to: Stage; label: string }>> = {
  bidding: { to: 'bought', label: 'I won it' },
  bought: { to: 'shipping', label: 'It’s on its way' },
  shipping: { to: 'repair', label: 'It arrived' },
  repair: { to: 'listed', label: 'List it' },
  lost: { to: 'bidding', label: 'Bid on it again' },
}

type Open = { to: Stage; title: string } | { to?: never; title: string } | null

/** One main button for the next step, and the other moves behind it. */
export function NextStep({ car }: { car: CarDetail }) {
  const [open, setOpen] = useState<Open>(null)
  const [selling, setSelling] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const next = NEXT[car.stage]
  const others = movesFrom(car.stage).filter((stage) => stage !== next?.to)
  // A car can be sold from any stage between bought and listed, such as as-is from repair.
  const sellable = (WORKING_STAGES as readonly Stage[]).includes(car.stage)
  if (!next && others.length === 0) return null
  const sell = () => {
    setSelling(true)
  }

  return (
    <section className="section next-step" aria-label="Next step">
      {next && (
        <Button
          onClick={() => {
            setOpen({ to: next.to, title: next.label })
          }}
        >
          {next.label}
        </Button>
      )}
      {car.stage === 'listed' && <Button onClick={sell}>Mark as sold</Button>}
      {car.stage === 'bidding' && (
        <Button
          variant="secondary"
          onClick={() => {
            setOpen({ to: 'lost', title: 'Didn’t get it' })
          }}
        >
          Didn’t get it
        </Button>
      )}
      {others.some((stage) => stage !== 'lost') && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setOpen({ title: 'Move to another stage' })
          }}
        >
          Move to another stage
        </button>
      )}
      {sellable && car.stage !== 'listed' && (
        <button type="button" className="link-button" onClick={sell}>
          Mark as sold
        </button>
      )}
      {/* Last, so a mistaken win is not undone by mistake too. Sellable cars are the won ones. */}
      {sellable && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setUndoing(true)
          }}
        >
          Undo the win
        </button>
      )}
      {open && (
        <MoveSheet
          car={car}
          title={open.title}
          submitLabel="Save"
          to={open.to}
          onClose={() => {
            setOpen(null)
          }}
        />
      )}
      {selling && (
        <SaleSheet
          car={car}
          onClose={() => {
            setSelling(false)
          }}
        />
      )}
      {undoing && (
        <UndoWin
          car={car}
          onClose={() => {
            setUndoing(false)
          }}
        />
      )}
    </section>
  )
}

/** Move a car won by mistake back to bidding, after naming the purchase it removes. */
function UndoWin({ car, onClose }: { car: CarDetail; onClose: () => void }) {
  const showToast = useToast()
  const { purchase_price_cents: price, purchase_date: bought, listed_date: listed } = car
  // A won car always has its purchase. The database checks it.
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
        {listed === null ? ' and ' : ', '}purchase date of {formatDate(bought)}
        {listed !== null && ` and listed date of ${formatDate(listed)}`}. Its other details stay,
        including the max bid.
      </p>
    </ConfirmDialog>
  )
}

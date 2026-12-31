import { useEffect, useRef, useState } from 'react'
import { undoWin, type CarDetail } from '../../api/cars.ts'
import { save, type Loaded } from '../../api/data.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Day } from '../../components/Details.tsx'
import { focusLost, focusOn, focusTitle } from '../../components/focus.ts'
import { useToast } from '../../components/toast.ts'
import {
  movesFrom,
  NEXT_MOVES,
  SELL_LABEL,
  WORKING_STAGES,
  type Stage,
} from '../../domain/stages.ts'
import { formatDate } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'
import { MoveSheet } from '../MoveSheet.tsx'
import { SaleSheet } from '../SaleSheet.tsx'

/** A move to a stage, or to one still to choose, from the stage the car was in when pressed. */
type Open = { from: Stage; to?: Stage; title: string } | null

/** One main button for the next step, and the other moves under it as quiet buttons that wrap. */
export function NextStep({ car, loaded }: { car: CarDetail; loaded: Loaded<CarDetail> }) {
  const [open, setOpen] = useState<Open>(null)
  const [selling, setSelling] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const main = useRef<HTMLButtonElement>(null)
  // A new stage can take away the button that moved the car, such as Undo sale or Mark as sold.
  // Then the focus goes to the main button of the next step, or to the title for a sold car.
  const stage = useRef(car.stage)
  useEffect(() => {
    if (stage.current === car.stage) return
    stage.current = car.stage
    if (focusLost() && !focusOn(main.current)) focusTitle()
  }, [car.stage])
  const next = NEXT_MOVES[car.stage]
  const others = movesFrom(car.stage).filter((stage) => stage !== next?.to)
  // A car can be sold from any stage between bought and listed, such as as-is from repair.
  const sellable = (WORKING_STAGES as readonly Stage[]).includes(car.stage)
  const moves = others.some((stage) => stage !== 'lost')
  if (!next && others.length === 0) return null
  const sell = () => {
    setSelling(true)
  }

  return (
    <section className="section next-step" aria-label="Next step">
      {next && (
        <Button
          ref={main}
          onClick={() => {
            setOpen({ from: car.stage, to: next.to, title: next.label })
          }}
        >
          {next.label}
        </Button>
      )}
      {car.stage === 'listed' && (
        <Button ref={main} onClick={sell}>
          {SELL_LABEL}
        </Button>
      )}
      {car.stage === 'bidding' && (
        <Button
          variant="secondary"
          onClick={() => {
            setOpen({ from: car.stage, to: 'lost', title: 'Didn’t get it' })
          }}
        >
          Didn’t get it
        </Button>
      )}
      {(moves || sellable) && (
        <div className="next-step__more">
          {moves && (
            <Button
              variant="quiet"
              onClick={() => {
                setOpen({ from: car.stage, title: 'Move to another stage' })
              }}
            >
              Move to another stage
            </Button>
          )}
          {sellable && car.stage !== 'listed' && (
            <Button variant="quiet" onClick={sell}>
              {SELL_LABEL}
            </Button>
          )}
          {/* Last, so a mistaken win is not undone by mistake too. Sellable cars are won. */}
          {sellable && (
            <Button
              variant="quiet"
              onClick={() => {
                setUndoing(true)
              }}
            >
              Undo the win
            </Button>
          )}
        </div>
      )}
      {open && (
        <MoveSheet
          loaded={loaded}
          from={open.from}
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
          loaded={loaded}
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

/** Move a car won by mistake back to bidding, after naming everything it removes. */
function UndoWin({ car, onClose }: { car: CarDetail; onClose: () => void }) {
  const showToast = useToast()
  const {
    purchase_price_cents: price,
    purchase_date: bought,
    pickup_deadline: pickup,
    listed_date: listed,
  } = car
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

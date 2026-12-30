import { useState } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { Button } from '../../components/Button.tsx'
import { movesFrom, type Stage } from '../../domain/stages.ts'
import { MoveSheet } from '../MoveSheet.tsx'

/** The usual next step from each stage. Listed cars wait for a sale, which has its own steps. */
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
  const next = NEXT[car.stage]
  const others = movesFrom(car.stage).filter((stage) => stage !== next?.to)
  if (!next && others.length === 0) return null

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
    </section>
  )
}

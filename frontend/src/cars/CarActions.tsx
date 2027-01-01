import { useEffect, useRef, useState } from 'react'
import type { CarDetail } from '../api/cars.ts'
import type { Loaded } from '../api/data.ts'
import { Button } from '../components/Button.tsx'
import { focusLost, focusOn, focusTitle, useKeptFocus } from '../components/focus.ts'
import { MenuButton, type MenuEntry } from '../components/MenuButton.tsx'
import {
  NEXT_MOVES,
  PURCHASED_STAGES,
  SELL_LABEL,
  WORKING_STAGES,
  type Stage,
} from '../domain/stages.ts'
import { FileInput } from '../files/FilePicker.tsx'
import { addFiles } from '../files/uploads.ts'
import { ExpenseSheet } from './ExpenseSheet.tsx'
import { MoveSheet } from './MoveSheet.tsx'
import { photosOf } from './photoPlace.ts'
import { SaleSheet } from './SaleSheet.tsx'
import { OfferSheet } from './sections/OfferSheet.tsx'
import { UndoSale } from './UndoSale.tsx'
import { UndoWin } from './UndoWin.tsx'
import type { CarData } from './useCarData.ts'
import { useDeleteCar } from './useDeleteCar.tsx'

type Open =
  /** To a stage, or to one still to choose, from the stage the car was in when pressed. */
  | { form: 'move'; from: Stage; to?: Stage; title: string }
  | { form: 'sale' | 'expense' | 'offer' | 'undo win' | 'undo sale' }

// A car can be sold from any stage between bought and listed, such as as-is from repair.
const isWorking = (stage: Stage) => (WORKING_STAGES as readonly Stage[]).includes(stage)

/** The entries of "More" that only some stages have, in order. */
const MOVES: readonly {
  label: string
  fits: (stage: Stage) => boolean
  open: (from: Stage) => Open
}[] = [
  {
    label: 'Move to another stage',
    fits: (stage) => stage === 'bidding' || isWorking(stage),
    open: (from) => ({ form: 'move', from, title: 'Move to another stage' }),
  },
  {
    label: SELL_LABEL,
    // The main button of a listed car.
    fits: (stage) => isWorking(stage) && stage !== 'listed',
    open: () => ({ form: 'sale' }),
  },
  { label: 'Undo the win', fits: isWorking, open: () => ({ form: 'undo win' }) },
  { label: 'Undo sale', fits: (stage) => stage === 'sold', open: () => ({ form: 'undo sale' }) },
]

/**
 * What can be done with the car: the next step as the one main button, "Add" and "More". Only what
 * its stage allows. The forms and questions are in here too and do not depend on the stage, so one
 * that is open stays, with what is typed, when the car is changed on another device.
 */
export function CarActions({
  car,
  loaded,
  expenses,
  canAddPhotos,
}: { car: CarDetail; loaded: Loaded<CarDetail> } & Pick<CarData, 'expenses' | 'canAddPhotos'>) {
  const { stage } = car
  const [open, setOpen] = useState<Open | null>(null)
  const close = () => {
    setOpen(null)
  }
  const deletion = useDeleteCar(car)
  const row = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLButtonElement>(null)
  const files = useRef<HTMLInputElement>(null)

  // A new stage can take away what moved the car: its button, or its entry in "More", such as Undo
  // sale. Then the focus goes to the main button of the next step, or to the title for a sold car.
  const before = useRef(stage)
  const chosen = useRef<{ menu: Element | null; fits: (stage: Stage) => boolean } | null>(null)
  useEffect(() => {
    if (before.current === stage) return
    before.current = stage
    const last = chosen.current
    chosen.current = null
    const entryGone = last?.menu === document.activeElement && !last.fits(stage)
    if ((focusLost() || entryGone) && !focusOn(main.current)) focusTitle()
  }, [stage])
  // A control can also go by itself, such as Photo in an open "Add" once adding is off.
  const kept = useKeptFocus(
    () =>
      (before.current === stage ? row.current?.querySelector<HTMLElement>('.menu > .button') : null) ??
      main.current ??
      document.querySelector<HTMLElement>('main h1'),
  )

  const next = NEXT_MOVES[stage]
  const add: MenuEntry[] = [
    ...(PURCHASED_STAGES.includes(stage)
      ? [
          {
            label: 'Expense',
            onSelect: () => {
              setOpen({ form: 'expense' })
            },
          },
        ]
      : []),
    { label: 'Note', onSelect: goToNewNote },
    ...(isWorking(stage)
      ? [
          {
            label: 'Offer',
            onSelect: () => {
              setOpen({ form: 'offer' })
            },
          },
        ]
      : []),
    ...(PURCHASED_STAGES.includes(stage)
      ? [{ label: 'Loan', to: `/loans/new?car=${String(car.id)}` }]
      : []),
    ...(canAddPhotos ? [{ label: 'Photo', onSelect: () => files.current?.click() }] : []),
  ]
  const more: MenuEntry[] = [
    { label: 'Edit', to: `/cars/${String(car.id)}/edit` },
    ...MOVES.filter(({ fits }) => fits(stage)).map(({ label, fits, open: form }) => ({
      label,
      onSelect: () => {
        chosen.current = { menu: document.activeElement, fits }
        setOpen(form(stage))
      },
    })),
    { label: 'Delete car', danger: true, onSelect: deletion.ask },
  ]

  return (
    <>
      <div ref={row} className="car-buttons" {...kept}>
        {next && (
          <Button
            ref={main}
            onClick={() => {
              setOpen({ form: 'move', from: stage, to: next.to, title: next.label })
            }}
          >
            {next.label}
          </Button>
        )}
        {stage === 'listed' && (
          <Button
            ref={main}
            onClick={() => {
              setOpen({ form: 'sale' })
            }}
          >
            {SELL_LABEL}
          </Button>
        )}
        {stage === 'bidding' && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen({ form: 'move', from: stage, to: 'lost', title: 'Didn’t get it' })
            }}
          >
            Didn’t get it
          </Button>
        )}
        {stage === 'sold' && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen({ form: 'sale' })
            }}
          >
            Edit sale
          </Button>
        )}
        <MenuButton label="Add" entries={add} />
        <MenuButton label="More" entries={more} busy={deletion.checking} />
      </div>
      {/* Apart, so that only a button that goes counts for the focus, not a form that closes. */}
      <div className="car-forms">
        {canAddPhotos && (
          <FileInput
            ref={files}
            accept="image/*"
            onChoose={(list) => {
              const place = photosOf(car)
              addFiles(list, { list: place.address, place })
              goToPhotos()
            }}
          />
        )}
        {open?.form === 'move' && (
          <MoveSheet
            loaded={loaded}
            from={open.from}
            title={open.title}
            submitLabel="Save"
            to={open.to}
            onClose={close}
          />
        )}
        {open?.form === 'sale' && <SaleSheet loaded={loaded} onClose={close} />}
        {open?.form === 'expense' && (
          <ExpenseSheet carId={car.id} expenses={expenses} onClose={close} onDeleted={close} />
        )}
        {open?.form === 'offer' && (
          <OfferSheet
            carId={car.id}
            // To add one. So none in the list is being changed meanwhile, or deleted.
            edit={null}
            sold={false}
            onSending={() => undefined}
            onClose={close}
            onDeleted={close}
          />
        )}
        {open?.form === 'undo win' && <UndoWin car={car} onClose={close} />}
        {open?.form === 'undo sale' && <UndoSale car={car} onClose={close} />}
        {deletion.dialogs}
      </div>
    </>
  )
}

/** The field of the notes that is always there. At once, so that a phone opens its keyboard. */
function goToNewNote() {
  const field = document.querySelector<HTMLElement>('[aria-labelledby="notes-title"] textarea')
  field?.focus()
  field?.scrollIntoView({ block: 'center' })
}

/** Where the chosen photos show on their way. */
function goToPhotos() {
  const title = document.getElementById('photos-title')
  focusOn(title)
  title?.scrollIntoView({ block: 'start' })
}

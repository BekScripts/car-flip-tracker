import { useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { deleteCar, fetchDeletion, type CarDetail, type Deletion } from '../../api/cars.ts'
import { describeError } from '../../api/client.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Sheet } from '../../components/Sheet.tsx'
import { useToast } from '../../components/toast.ts'
import { carName } from '../../domain/cars.ts'
import { forgetPlaces } from '../../files/uploads.ts'

/** Delete the car, after a warning that says what goes with it, or say why it cannot be. */
export function DeleteCar({ car }: { car: CarDetail }) {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [checking, setChecking] = useState(false)
  // Set at once, so a second press in the same moment is also refused.
  const busy = useRef(false)
  const [deletion, setDeletion] = useState<Deletion | null>(null)

  async function ask() {
    // Pressed again while checking: nothing more is sent or opened.
    if (busy.current) return
    busy.current = true
    setChecking(true)
    try {
      setDeletion(await fetchDeletion(car.id, new AbortController().signal))
    } catch (error) {
      showToast(`Could not check what goes with the car. ${describeError(error)}`)
    } finally {
      busy.current = false
      setChecking(false)
    }
  }

  return (
    <section className="section">
      {/*
        Never disabled, so it keeps the focus while the check runs, and the dialogs can give it
        back when they close. A screen reader hears that it is busy.
      */}
      <Button variant="danger" aria-disabled={checking} onClick={() => void ask()}>
        Delete car
      </Button>
      <span className="visually-hidden" aria-live="polite">
        {checking ? 'Checking what goes with the car…' : ''}
      </span>
      {deletion?.refusal && (
        <Sheet
          title="This car cannot be deleted"
          onClose={() => {
            setDeletion(null)
          }}
        >
          <p>{deletion.refusal}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setDeletion(null)
            }}
          >
            Close
          </Button>
        </Sheet>
      )}
      {deletion && !deletion.refusal && (
        <ConfirmDialog
          title="Delete this car?"
          confirmLabel="Delete car"
          danger
          onCancel={() => {
            setDeletion(null)
          }}
          onConfirm={async () => {
            await deleteCar(car.id)
            forgetPlaces(({ carId }) => carId === car.id)
            setDeletion(null)
            navigate('/cars', { replace: true })
            showToast(`Deleted the ${carName(car)}`)
          }}
        >
          <p>{whatGoes(deletion)} This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  )
}

/** "This also deletes 2 expenses, 3 photos or PDFs and its stage history (2 changes)." */
function whatGoes({
  expenses,
  paperwork_items: paperwork,
  offers,
  notes,
  files,
  stage_changes: changes,
}: Deletion) {
  const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`
  const parts = [
    expenses > 0 && count(expenses, 'expense', 'expenses'),
    paperwork > 0 && count(paperwork, 'paperwork item', 'paperwork items'),
    offers > 0 && count(offers, 'offer', 'offers'),
    notes > 0 && count(notes, 'note', 'notes'),
    files > 0 && count(files, 'photo or PDF', 'photos or PDFs'),
  ].filter(Boolean)
  const history = `its stage history (${count(changes, 'change', 'changes')})`
  if (parts.length === 0) return `This also deletes ${history}.`
  return `This also deletes ${parts.join(', ')} and ${history}.`
}

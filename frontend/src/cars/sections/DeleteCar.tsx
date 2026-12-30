import { useState } from 'react'
import { useLocation } from 'wouter'
import { deleteCar, fetchDeletion, type CarDetail, type Deletion } from '../../api/cars.ts'
import { describeError } from '../../api/client.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Sheet } from '../../components/Sheet.tsx'
import { useToast } from '../../components/toast.ts'
import { carName } from '../../domain/cars.ts'

/** Delete the car, after a warning that says what goes with it, or say why it cannot be. */
export function DeleteCar({ car }: { car: CarDetail }) {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [checking, setChecking] = useState(false)
  const [deletion, setDeletion] = useState<Deletion | null>(null)

  async function ask() {
    setChecking(true)
    try {
      setDeletion(await fetchDeletion(car.id, new AbortController().signal))
    } catch (error) {
      showToast(`Could not check what goes with the car. ${describeError(error)}`)
    } finally {
      setChecking(false)
    }
  }

  return (
    <section className="section">
      <Button variant="secondary" disabled={checking} onClick={() => void ask()}>
        Delete car
      </Button>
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

function whatGoes({ expenses, stage_changes: changes }: Deletion): string {
  const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`
  const history = `its stage history (${count(changes, 'change', 'changes')})`
  if (expenses === 0) return `This also deletes ${history}.`
  return `This also deletes ${count(expenses, 'expense', 'expenses')} and ${history}.`
}

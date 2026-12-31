import { useRef, useState, type ReactNode } from 'react'
import { describeError } from '../api/client.ts'
import { Button } from './Button.tsx'
import { Sheet } from './Sheet.tsx'
import { ErrorState } from './States.tsx'

interface ConfirmDialogProps {
  title: string
  /** What will happen, including anything that cannot be undone. */
  children: ReactNode
  /** Name the action, such as "Delete car", instead of "OK". */
  confirmLabel: string
  danger?: boolean
  /** Close the dialog in here when it worked. When it fails, the dialog stays and says why. */
  onConfirm: () => Promise<void>
  onCancel: () => void
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false)
  // Set at once, so a second press in the same moment sends nothing either.
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <Sheet title={title} onClose={onCancel}>
      <div>{children}</div>
      {error !== null && <ErrorState message={error} />}
      {/* Never disabled, so it keeps the focus when it fails. */}
      <Button
        variant={danger ? 'danger-filled' : 'primary'}
        aria-disabled={busy}
        onClick={() => void confirm()}
      >
        {confirmLabel}
      </Button>
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
    </Sheet>
  )
}

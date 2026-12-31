import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { returnFocus } from './focus.ts'
import './Sheet.css'

interface SheetProps {
  title: string
  onClose: () => void
  children: ReactNode
}

/**
 * A panel over the page: at the bottom on a phone, in the middle on a wide screen.
 * It is open for as long as it is rendered: {open && <Sheet …>}.
 * Tapping outside does not close it, so a stray tap cannot throw away what was typed.
 */
export function Sheet({ title, onClose, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  // The browser keeps the focus inside, closes on Escape, and returns the focus afterwards. That
  // last part needs close() to run while the dialog is still in the page, so not in useEffect.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (dialog === null) return
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      returnFocus(dialog, opener)
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onClose={(event) => {
        // Events from a dialog inside this one also arrive here.
        if (event.target === event.currentTarget && !event.currentTarget.open) onClose()
      }}
    >
      <header className="sheet__header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="sheet__close" aria-label="Close" onClick={onClose}>
          <span aria-hidden="true">✕</span>
        </button>
      </header>
      <div className="sheet__body">{children}</div>
    </dialog>
  )
}

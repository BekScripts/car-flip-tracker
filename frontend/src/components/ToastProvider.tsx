import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { describeError } from '../api/client.ts'
import { loadLatest, onComingBack, useComingBack } from '../api/data.ts'
import { focusTitle, keepPlace } from './focus.ts'
import { ToastContext, type ShowToast, type ToastOptions } from './toast.ts'
import './Toast.css'

const SHOW_MS = 5000
const SHOW_WITH_UNDO_MS = 10_000

interface Toast extends ToastOptions {
  id: number
  message: string
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null)
  // The figures from before stay in place meanwhile, so that nothing moves. This says what they are.
  const comingBack = useComingBack()
  const stopKeeping = useRef<(() => void) | null>(null)
  useEffect(
    () =>
      onComingBack(() => {
        stopKeeping.current?.()
        stopKeeping.current = keepPlace()
      }),
    [],
  )
  useEffect(() => {
    if (comingBack !== 'loading') return
    return () => {
      stopKeeping.current?.()
      stopKeeping.current = null
    }
  }, [comingBack])
  const [closed, setClosed] = useState(false)
  if (closed && comingBack !== 'failed') setClosed(false)

  const showToast = useCallback<ShowToast>((message, options) => {
    setToast((previous) => ({ ...options, message, id: (previous?.id ?? 0) + 1 }))
  }, [])

  const dismiss = useCallback(() => {
    setToast(null)
  }, [])

  // Undo and Close go with the toast, so the focus goes to the title of the screen.
  const close = () => {
    dismiss()
    focusTitle()
  }

  async function undo(onUndo: () => Promise<void>) {
    close()
    try {
      await onUndo()
    } catch (error) {
      showToast(`Could not undo. ${describeError(error)}`)
    }
  }

  return (
    <ToastContext value={showToast}>
      {children}
      {/* Always in the page, because screen readers only announce changes inside it. */}
      <div className="toast-area" role="status">
        {comingBack === 'loading' && (
          <p className="toast toast--loading">Loading the latest figures…</p>
        )}
        {/* The part that failed says so too, but it can be above or below what is in the window. */}
        {comingBack === 'failed' && !closed && (
          <div className="toast">
            <span className="toast__message">Could not load the latest figures.</span>
            <button type="button" className="toast__undo" onClick={loadLatest}>
              Try again
            </button>
            <button
              type="button"
              className="toast__close"
              onClick={() => {
                setClosed(true)
                focusTitle()
              }}
            >
              Close
            </button>
          </div>
        )}
        {toast && (
          <ToastMessage
            key={toast.id}
            toast={toast}
            onDismiss={dismiss}
            onClose={close}
            onUndo={undo}
          />
        )}
      </div>
    </ToastContext>
  )
}

function ToastMessage({
  toast: { message, onUndo: undoAction, stays = false },
  onDismiss,
  onClose,
  onUndo,
}: {
  toast: Toast
  /** Goes by itself. */
  onDismiss: () => void
  /** Closed with its button. */
  onClose: () => void
  onUndo: (action: () => Promise<void>) => Promise<void>
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const paused = hovered || focused

  // Stays while someone points at it or has reached Undo with the keyboard.
  useEffect(() => {
    if (stays || paused) return
    const timer = setTimeout(onDismiss, undoAction ? SHOW_WITH_UNDO_MS : SHOW_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [stays, paused, undoAction, onDismiss])

  return (
    <div
      className="toast"
      onPointerEnter={(event) => {
        // A finger does not hover, and its "leave" is not always reported.
        if (event.pointerType === 'mouse') setHovered(true)
      }}
      onPointerLeave={() => {
        setHovered(false)
      }}
      onFocus={() => {
        setFocused(true)
      }}
      onBlur={() => {
        setFocused(false)
      }}
    >
      <span className="toast__message">{message}</span>
      {undoAction && (
        <button type="button" className="toast__undo" onClick={() => void onUndo(undoAction)}>
          Undo
        </button>
      )}
      {stays && (
        <button type="button" className="toast__close" onClick={onClose}>
          Close
        </button>
      )}
    </div>
  )
}

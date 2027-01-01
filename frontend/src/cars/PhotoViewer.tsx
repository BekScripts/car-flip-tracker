import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { fileUrl, type SavedFile } from '../api/files.ts'
import { Button } from '../components/Button.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { focusOn } from '../components/focus.ts'
import { PhotoSheet } from '../files/PhotoSheet.tsx'
import { formatDayOf } from '../format/date.ts'
import { photoLabel } from './photoPlace.ts'

/**
 * One photo of the car, whole, with the ones before and after it. It stays open from one photo to
 * the next, so the focus stays on the button that was pressed.
 */
export function PhotoViewer({
  photos,
  photo,
  onShow,
  onDelete,
  onClose,
}: {
  photos: readonly SavedFile[]
  /** One of them. When it is deleted, this is another one. */
  photo: SavedFile
  onShow: (photo: SavedFile) => void
  onDelete: (photo: SavedFile) => Promise<void>
  onClose: () => void
}) {
  const place = photos.indexOf(photo)
  const before = photos[place - 1]
  const after = photos[place + 1]

  // The photo the question is about. It is gone together with that photo.
  const [asking, setAsking] = useState<number | null>(null)
  const asks = asking === photo.id
  const deleteButton = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)
  useLayoutEffect(() => {
    // The browser does this too, but not Safari, where a tap does not focus a button.
    if (asked.current && !asks) focusOn(deleteButton.current)
    asked.current = asks
  }, [asks])

  // The title of the sheet is read when it opens. After that, a change is only heard from here.
  const [first] = useState(photo.id)
  const [moved, setMoved] = useState(false)
  if (!moved && photo.id !== first) setMoved(true)

  const pressed = useEffectEvent((event: KeyboardEvent) => {
    // Alt and an arrow is Back in the browser.
    if (asks || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = event.key === 'ArrowLeft' ? before : after
    if (next) onShow(next)
  })
  useEffect(() => {
    document.addEventListener('keydown', pressed)
    return () => {
      document.removeEventListener('keydown', pressed)
    }
  }, [])

  return (
    <PhotoSheet
      title={`Photo ${String(place + 1)} of ${String(photos.length)}`}
      name={photo.original_name}
      address={fileUrl(photo.id)}
      width={photo.width ?? 1}
      height={photo.height ?? 1}
      steady
      under={
        <>
          {photos.length > 1 && (
            <div className="photo-moves">
              {/* Never disabled, so that the last one keeps the focus. */}
              <Button
                variant="secondary"
                aria-disabled={before === undefined}
                onClick={() => {
                  if (before) onShow(before)
                }}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                aria-disabled={after === undefined}
                onClick={() => {
                  if (after) onShow(after)
                }}
              >
                Next
              </Button>
            </div>
          )}
          <p className="photo-day">Added {formatDayOf(photo.created_at)}</p>
          <span className="visually-hidden" role="status">
            {moved && photoLabel(photos, photo)}
          </span>
        </>
      }
      actions={
        <>
          <Button
            ref={deleteButton}
            variant="danger"
            onClick={() => {
              setAsking(photo.id)
            }}
          >
            Delete photo
          </Button>
          {asks && (
            <ConfirmDialog
              title="Delete this photo?"
              confirmLabel="Delete photo"
              danger
              onCancel={() => {
                setAsking(null)
              }}
              onConfirm={() => onDelete(photo)}
            >
              <p>This cannot be undone.</p>
            </ConfirmDialog>
          )}
        </>
      }
      onClose={onClose}
    />
  )
}

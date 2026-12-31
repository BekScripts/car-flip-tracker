import { useId, useLayoutEffect, useRef, useState } from 'react'
import { save } from '../api/data.ts'
import { deleteFile, fileUrl, type SavedFile } from '../api/files.ts'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { focusLost, focusOn, useKeptFocus } from '../components/focus.ts'
import { FilePicker } from '../files/FilePicker.tsx'
import { FileRows } from '../files/FileRows.tsx'
import { PhotoSheet } from '../files/PhotoSheet.tsx'
import {
  addFiles,
  forgetFile,
  isActive,
  savedMeanwhile,
  useUploads,
  type Place,
  type Run,
  type Upload,
} from '../files/uploads.ts'
import { notAdded } from '../files/words.ts'
import { countReceipts, RECEIPTS } from './receiptPlace.ts'

/** "Sending 2 of 5…", then how it ended. */
function progress(uploads: readonly Upload[], run: Run | undefined, savedCount: number): string {
  if (uploads.some(isActive) && run !== undefined) {
    return `Sending ${String(Math.min(run.done + 1, run.total))} of ${String(run.total)}…`
  }
  const failed = uploads.filter(({ place, state }) => place !== null && state === 'failed').length
  if (failed > 0) return `${notAdded(failed, savedCount + failed, RECEIPTS)}.`
  return run !== undefined && run.saved > 0 ? `Added ${countReceipts(run.saved)}.` : ''
}

interface ReceiptsProps {
  /** The form they are chosen in. */
  list: string
  /** Null while the expense is not saved. Then they wait. */
  place: Place | null
  /** What the API has now, also when the form started from something older. */
  files: readonly SavedFile[]
  canAdd: boolean
  /** The expense was just added: its receipts are only shown while they are sent. */
  justAdded?: boolean
}

/** The receipts of an expense: what is there, what is being sent, and a button to add more. */
export function Receipts({ list, place, files, canAdd, justAdded = false }: ReceiptsProps) {
  const { uploads: all, runs } = useUploads()
  const uploads = all.filter((upload) =>
    place === null ? upload.list === list : upload.place?.address === place.address,
  )
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  const kept = useKeptFocus(() => add.current ?? title.current)
  const [open, setOpen] = useState<SavedFile | null>(null)
  const [deleting, setDeleting] = useState<SavedFile | null>(null)

  // The form that was here has gone, and the focus with its button.
  useLayoutEffect(() => {
    if (justAdded && focusLost()) focusOn(title.current)
  }, [justAdded])

  if (!canAdd && files.length === 0 && uploads.length === 0) return null
  const savedCount = files.length + savedMeanwhile(files, uploads).length
  const status = place === null ? '' : progress(uploads, runs[place.address], savedCount)

  return (
    <section className="receipts" aria-labelledby={titleId} {...kept}>
      <h3 id={titleId} ref={title}>
        Receipts
      </h3>
      {!justAdded && canAdd && (
        <p className="receipts__hint">
          {place === null ? 'Added when you save.' : 'Added and deleted right away.'}
        </p>
      )}
      <FileRows
        files={files}
        uploads={uploads}
        onOpen={justAdded ? undefined : setOpen}
        onDelete={justAdded ? undefined : setDeleting}
      />
      {/* Always there, so that a screen reader hears what changes in it. */}
      <p className="receipts__status" role="status">
        {justAdded && uploads.some(({ state }) => state === 'failed') && !uploads.some(isActive)
          ? `The expense is saved. ${status}`
          : status}
      </p>
      {canAdd && !justAdded && (
        <FilePicker
          ref={add}
          label="Add photo or PDF"
          accept="image/*,application/pdf"
          onChoose={(chosen) => {
            addFiles(chosen, { list, place })
          }}
        />
      )}
      {open !== null && (
        <PhotoSheet
          title="Receipt"
          name={open.original_name}
          address={fileUrl(open.id)}
          width={open.width ?? 1}
          height={open.height ?? 1}
          onClose={() => {
            setOpen(null)
          }}
        />
      )}
      {deleting !== null && (
        <ConfirmDialog
          title="Delete this receipt?"
          confirmLabel="Delete receipt"
          danger
          onCancel={() => {
            setDeleting(null)
          }}
          onConfirm={async () => {
            await save(() => deleteFile(deleting.id))
            if (place !== null) forgetFile(deleting.id, place.address)
            setDeleting(null)
          }}
        >
          <p className="receipts__name">{deleting.original_name}</p>
          <p>This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  )
}

/**
 * Under a new form: how the receipts of the expenses added before it are doing. Only what failed
 * has a row, with "Try again".
 */
export function EarlierReceipts({ places }: { places: readonly Place[] }) {
  const { uploads, runs } = useUploads()
  const part = useRef<HTMLDivElement>(null)
  const kept = useKeptFocus(
    () => part.current?.closest('dialog')?.querySelector<HTMLElement>('h2') ?? null,
  )
  const shown = places.flatMap((place) => {
    const here = uploads.filter((upload) => upload.place?.address === place.address)
    const open = here.filter((upload) => isActive(upload) || upload.state === 'failed')
    if (open.length === 0) return []
    const saved = here.filter((upload) => upload.state === 'saved').length
    const troubled = here.filter((upload) => upload.state === 'failed' || upload.retried)
    return [{ place, troubled, status: progress(here, runs[place.address], saved) }]
  })
  return (
    <div className="receipts" ref={part} {...kept}>
      <div className="receipts__status" role="status">
        {shown.map(({ place, status }) => (
          <p key={place.address}>
            Receipts of {place.name}: {status}
          </p>
        ))}
      </div>
      {shown.map(({ place, troubled }) => (
        <FileRows key={place.address} files={[]} uploads={troubled} />
      ))}
    </div>
  )
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { ApiError } from '../../api/client.ts'
import { loadAgain, save, type Loaded } from '../../api/data.ts'
import { deleteFile, type PhotoList, type SavedFile } from '../../api/files.ts'
import { Button } from '../../components/Button.tsx'
import { focusOn, focusTitle, useKeptFocus, useTryingAgain } from '../../components/focus.ts'
import { EmptyState, ErrorState, LoadingState } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import { FilePicker } from '../../files/FilePicker.tsx'
import { FileRows } from '../../files/FileRows.tsx'
import {
  addFiles,
  forgetFile,
  forgetSaved,
  isActive,
  retry,
  savedMeanwhile,
  useUploads,
} from '../../files/uploads.ts'
import { PhotoGrid } from '../PhotoGrid.tsx'
import { photosOf } from '../photoPlace.ts'
import { PhotoViewer } from '../PhotoViewer.tsx'

/**
 * The photos of the car, in every stage. They are apart from its paperwork: "Photos of the damage"
 * is ticked off by hand there. See "Files" in docs/domain.md.
 */
export function CarPhotos({ car, photos, canAddPhotos }: CarPhotosProps) {
  // Nothing of one car stays for the next.
  return <Photos key={car.id} car={car} result={photos} canAdd={canAddPhotos} />
}

interface CarPhotosProps {
  car: CarDetail
  photos: Loaded<PhotoList>
  canAddPhotos: boolean
}

function Photos({
  car,
  result,
  canAdd,
}: {
  car: CarDetail
  result: Loaded<PhotoList>
  canAdd: boolean
}) {
  const place = photosOf(car)
  const { address } = place
  const { data: loaded, error } = result
  const tryingAgain = useTryingAgain(result)
  const showToast = useToast()
  const { uploads: all, runs } = useUploads()
  const uploads = all.filter((upload) => upload.place?.address === address)

  // Deleted, also while the list on screen still has them. An id is never used again.
  const [deleted, setDeleted] = useState<ReadonlySet<number>>(new Set())
  // Maybe deleted: there was no clear answer. The list that loads after it decides.
  const unsure = useRef(new Set<number>())
  useEffect(() => {
    if (!loaded) return
    const ids = loaded.photos.map(({ id }) => id)
    forgetSaved(ids)
    for (const id of unsure.current) if (!ids.includes(id)) forgetFile(id, address)
    unsure.current.clear()
  }, [loaded, address])

  const known = loaded?.photos ?? []
  const photos = [...known, ...savedMeanwhile(known, uploads)]
    .filter(({ id }) => !deleted.has(id))
    // The order of the API. One that was tried again is saved after the others.
    .sort((a, b) => a.id - b.id)
  const unsaved = uploads.filter(({ saved }) => saved === null)

  // The photo in the viewer. When it is gone, the next one shows, or the one before the last.
  const [open, setOpen] = useState<number | null>(null)
  const shown =
    open === null ? undefined : (photos.find(({ id }) => id >= open) ?? photos.at(-1))
  if (open !== (shown?.id ?? null)) setOpen(shown?.id ?? null)

  // Closed for whatever reason, the focus goes to the photo that showed last.
  const ids = useId()
  const idOf = ({ id }: Pick<SavedFile, 'id'>) => `${ids}-${String(id)}`
  const title = useRef<HTMLHeadingElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  const kept = useKeptFocus(
    () => add.current ?? title.current ?? document.querySelector<HTMLElement>('main h1'),
  )
  const last = useRef<string | null>(null)
  const showing = shown ? idOf(shown) : null
  useLayoutEffect(() => {
    const closed = showing === null ? last.current : null
    last.current = showing
    if (closed === null) return
    if (!focusOn(document.getElementById(closed) ?? title.current)) focusTitle()
  }, [showing])

  async function remove({ id }: SavedFile) {
    try {
      await save(() => deleteFile(id))
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : null
      // Without an answer everything has loaded again already. After these it has not.
      if (status !== null && (status === 404 || status >= 500)) loadAgain()
      if (status === null || status >= 500) unsure.current.add(id)
      // A 404 means that it is deleted already.
      if (status !== 404) throw caught
    }
    forgetFile(id, address)
    setDeleted((previous) => new Set(previous).add(id))
    showToast('Deleted the photo')
  }

  const failed = error !== null || tryingAgain
  if (loaded && !failed && !canAdd && photos.length === 0 && unsaved.length === 0) return null

  const run = runs[address]
  const again = unsaved.filter(({ state, canRetry }) => state === 'failed' && canRetry)
  return (
    <section className="section" aria-labelledby="photos-title">
      <h2 id="photos-title" ref={title}>
        Photos
      </h2>
      {error !== null && (
        <ErrorState title="Could not load the photos" message={error} onRetry={result.reload} />
      )}
      {error === null && (loaded === undefined || tryingAgain) && <LoadingState />}
      {/* Not around Try again, which looks after the focus by itself. */}
      <div className="section" {...kept}>
        {canAdd && photos.length === 0 && unsaved.length === 0 && (
          <EmptyState title="No photos yet" />
        )}
        <PhotoGrid
          photos={photos}
          uploads={unsaved}
          round={loaded}
          idOf={idOf}
          onOpen={({ id }) => {
            setOpen(id)
          }}
        />
        {canAdd && (
          <FilePicker
            ref={add}
            label="Add photos"
            accept="image/*"
            onChoose={(chosen) => {
              addFiles(chosen, { list: address, place })
            }}
          />
        )}
        {/* A row for each one that failed, with the reason. It stays while it is sent again. */}
        <FileRows
          files={[]}
          uploads={unsaved.filter(({ state, retried }) => state === 'failed' || retried)}
        />
        {again.length > 1 && (
          <Button
            variant="secondary"
            icon="retry"
            onClick={() => {
              for (const { key } of again) retry(key)
              // This button goes now.
              focusOn(add.current ?? title.current)
            }}
          >
            Try all again
          </Button>
        )}
        {/* Always there, so that it is read out. How it ended is only said by the toast. */}
        <p className="photos-status" role="status">
          {run !== undefined && unsaved.some(isActive)
            ? `Sending ${String(Math.min(run.done + 1, run.total))} of ${String(run.total)}…`
            : ''}
        </p>
        {shown && (
          <PhotoViewer
            photos={photos}
            photo={shown}
            onShow={({ id }) => {
              setOpen(id)
            }}
            onDelete={remove}
            onClose={() => {
              setOpen(null)
            }}
          />
        )}
      </div>
    </section>
  )
}

import type { ReactNode } from 'react'
import { smallFileUrl, type SavedFile } from '../api/files.ts'
import { Icon } from '../components/Icon.tsx'
import { rowKey, type Upload } from '../files/uploads.ts'
import { photoLabel } from './photoPlace.ts'
import { SmallPicture } from './SmallPicture.tsx'
import './photos.css'

/**
 * Small pictures side by side: the saved ones open, then those on their way or not added. Each has
 * its room before its picture is there, so nothing under the grid moves when it loads.
 */
export function PhotoGrid({
  photos,
  uploads,
  round,
  idOf,
  onOpen,
}: {
  photos: readonly SavedFile[]
  /** Those that are not saved. */
  uploads: readonly Upload[]
  /** Another one each time the list has loaded. A picture that failed is then tried again. */
  round: unknown
  /** The id of the button of a photo. */
  idOf: (photo: SavedFile) => string
  onOpen: (photo: SavedFile) => void
}) {
  if (photos.length + uploads.length === 0) return null
  return (
    <ul className="photos" role="list">
      {photos.map((photo) => (
        <li key={rowKey(photo)}>
          <button
            type="button"
            id={idOf(photo)}
            className="photo-tile photo-tile--opens"
            onClick={() => {
              onOpen(photo)
            }}
          >
            <span className="visually-hidden">{photoLabel(photos, photo)}</span>
            <SmallPicture address={smallFileUrl(photo.id)} round={round} />
          </button>
        </li>
      ))}
      {uploads.map((upload) => (
        <li key={upload.key} className="photo-tile">
          {upload.picture === null ? <Icon name="camera" /> : <img src={upload.picture} alt="" />}
          <span className="photo-tile__state">
            <span className="visually-hidden">{upload.name}: </span>
            {STATES[upload.state]}
          </span>
        </li>
      ))}
    </ul>
  )
}

const STATES: Record<Upload['state'], ReactNode> = {
  waiting: 'Waiting',
  sending: 'Sending…',
  failed: <span className="photo-tile__failed">Not added</span>,
  saved: null,
}

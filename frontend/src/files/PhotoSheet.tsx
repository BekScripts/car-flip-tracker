import { useState, type CSSProperties, type ReactNode } from 'react'
import { Sheet } from '../components/Sheet.tsx'
import { ErrorState } from '../components/States.tsx'
import './files.css'

/** One photo, whole, in a sheet. Its room is there before it has loaded, so nothing moves. */
export function PhotoSheet({
  title,
  name,
  address,
  width,
  height,
  steady = false,
  under,
  actions,
  onClose,
}: {
  title: string
  /** Of the file. It is also what a screen reader says of the photo. */
  name: string
  address: string
  width: number
  height: number
  /**
   * For more than one photo in the same sheet: every photo gets the same room, and its name one
   * line, so that no button moves from one photo to the next.
   */
  steady?: boolean
  /** Right under the photo, such as the buttons to the next one. */
  under?: ReactNode
  /** Buttons with "Download". */
  actions?: ReactNode
  onClose: () => void
}) {
  const photo = <Photo key={address} name={name} address={address} width={width} height={height} />
  const buttons = (
    <>
      <a className="button button--secondary" href={address} download>
        Download
      </a>
      {actions}
    </>
  )
  return (
    <Sheet title={title} onClose={onClose}>
      {steady ? <div className="photo-room">{photo}</div> : photo}
      {under}
      <p className={steady ? 'photo__name photo__name--line' : 'photo__name'}>{name}</p>
      {steady ? <div className="photo-buttons">{buttons}</div> : buttons}
    </Sheet>
  )
}

function Photo({
  name,
  address,
  width,
  height,
}: {
  name: string
  address: string
  width: number
  height: number
}) {
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading')
  if (state === 'failed') {
    return (
      <ErrorState
        title="Could not load"
        message="The photo did not arrive."
        onRetry={() => {
          setState('loading')
        }}
      />
    )
  }
  const room = { '--photo-width': width, '--photo-height': height } as CSSProperties
  return (
    <div className="photo" style={room}>
      {state === 'loading' && (
        <span className="photo__loading" role="status" data-loading>
          Loading…
        </span>
      )}
      <img
        src={address}
        alt={name}
        onLoad={() => {
          setState('shown')
        }}
        onError={() => {
          setState('failed')
        }}
      />
    </div>
  )
}

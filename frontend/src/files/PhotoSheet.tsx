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
  actions,
  onClose,
}: {
  title: string
  /** Of the file. It is also what a screen reader says of the photo. */
  name: string
  address: string
  width: number
  height: number
  /** Buttons under "Download", such as to the next photo. */
  actions?: ReactNode
  onClose: () => void
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <Photo key={address} name={name} address={address} width={width} height={height} />
      <p className="photo__name">{name}</p>
      <a className="button button--secondary" href={address} download>
        Download
      </a>
      {actions}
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

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { smallFileUrl } from '../api/files.ts'
import { Icon } from '../components/Icon.tsx'
import { takeTurn } from './pictureTurns.ts'
import './inventory.css'
import './photos.css'

/** Never marked as loading, since one out of the window does not load. */
export function SmallPicture({
  address,
  round,
  broken = <span className="photo-tile__broken">Could not load</span>,
}: {
  address: string
  /** Another one each time what holds it has loaded. A picture that failed is then tried again. */
  round: unknown
  /** Shown in its place when it cannot be loaded. */
  broken?: ReactNode
}) {
  const [failed, setFailed] = useState<{ round: unknown } | null>(null)
  if (failed !== null && failed.round === round) {
    return broken
  }
  return (
    <LaterPicture
      address={address}
      onFail={() => {
        setFailed({ round })
      }}
    />
  )
}

/** Asked for near the window, a few at a time. */
function LaterPicture({ address, onFail }: { address: string; onFail: () => void }) {
  const room = useRef<HTMLSpanElement>(null)
  const over = useRef<(() => void) | null>(null)
  const [started, setStarted] = useState(false)

  useEffect(() => {
    if (room.current === null) return
    let asked = false
    const near = new IntersectionObserver(
      (entries) => {
        if (asked) return
        // Out of the window again before its turn, it lets the others go first.
        over.current?.()
        over.current = null
        if (entries.at(-1)?.isIntersecting !== true) return
        over.current = takeTurn(() => {
          asked = true
          setStarted(true)
        })
      },
      // Half a window ahead, so that most are there when they are scrolled to.
      { rootMargin: '50% 0px' },
    )
    near.observe(room.current)
    return () => {
      near.disconnect()
      over.current?.()
      over.current = null
    }
  }, [])

  return (
    <span ref={room} className="photo-tile__picture">
      {started && (
        <img
          src={address}
          alt=""
          decoding="async"
          onLoad={() => {
            over.current?.()
          }}
          onError={onFail}
        />
      )}
    </span>
  )
}

/**
 * The first photo of a car beside its name, in a room that stays the same: empty while it loads,
 * "Failed", or the car icon without a photo. Screen readers skip it, as the name is beside it.
 */
export function CarPicture({ photoId, round }: { photoId: number | null; round: unknown }) {
  return (
    <span className="car-picture" aria-hidden="true">
      {photoId === null ? (
        <Icon name="car" />
      ) : (
        <SmallPicture
          key={photoId}
          address={smallFileUrl(photoId)}
          round={round}
          broken={<span>Failed</span>}
        />
      )}
    </span>
  )
}

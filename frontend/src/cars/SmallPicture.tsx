import { useEffect, useRef, useState } from 'react'
import { takeTurn } from './pictureTurns.ts'
import './photos.css'

/** Never marked as loading, since one out of the window does not load. */
export function SmallPicture({ address, round }: { address: string; round: unknown }) {
  const [failed, setFailed] = useState<{ round: unknown } | null>(null)
  if (failed !== null && failed.round === round) {
    return <span className="photo-tile__broken">Could not load</span>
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

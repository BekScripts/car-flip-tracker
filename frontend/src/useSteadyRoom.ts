import { useLayoutEffect, useRef } from 'react'

/**
 * While a new answer is worked out, keeps the room the last one took, so what is under it does not
 * jump. Only its height is kept, never the old answer.
 */
export function useSteadyRoom<T extends HTMLElement>(working: boolean) {
  const ref = useRef<T>(null)
  const room = useRef(0)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    if (working) {
      element.style.minHeight = room.current > 0 ? `${String(room.current)}px` : ''
    } else {
      element.style.minHeight = ''
      room.current = element.offsetHeight
    }
  })
  return ref
}

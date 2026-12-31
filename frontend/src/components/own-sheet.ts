import { useCallback, useLayoutEffect, useRef } from 'react'

/** Asks whether the component is still on screen, such as after a save it waited for. */
export function useStillShown(): () => boolean {
  const shown = useRef(false)
  // Gone before anything else is shown in its place.
  useLayoutEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])
  return useCallback(() => shown.current, [])
}

/**
 * What a sheet calls once its save is done. A sheet closed while it saves can be opened again
 * before the answer comes, and that one must stay open.
 */
export function useOwnClose(close: () => void): () => void {
  const stillShown = useStillShown()
  return () => {
    if (stillShown() || document.querySelector('dialog[open]') === null) close()
  }
}

import { useCallback, useSyncExternalStore } from 'react'

/**
 * Whether a media query such as "(min-width: 56.25rem)" matches now, kept up to date. For moving a
 * control, rather than drawing it twice and hiding one, so it is there once for screen readers and
 * the keyboard too. False where matchMedia is missing.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => undefined
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => {
        list.removeEventListener('change', onChange)
      }
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  )
}

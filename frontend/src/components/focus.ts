import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent as ReactFocusEvent } from 'react'

// When the control that has the focus goes away, the browser puts the focus back at the top of the
// page, and someone on a keyboard or a screen reader has to find their place again. These give it a
// place nearby instead. The rules are in docs/design/system.md, under "Focus".

/**
 * Focus an element, also one that Tab does not reach, such as a heading. The page only scrolls to
 * it when the focus shows, as after a key: after a tap or a click it stays where it is.
 */
export function focusOn(element: HTMLElement | null | undefined): boolean {
  if (!element?.isConnected) return false
  if (!element.matches('a[href], button, input, select, textarea, [tabindex]')) {
    element.tabIndex = -1
  }
  element.focus({ preventScroll: true })
  if (element.matches(':focus-visible')) element.scrollIntoView({ block: 'nearest' })
  return document.activeElement === element
}

/** Nothing has the focus, as when it went away with its control. */
export function focusLost(): boolean {
  const active = document.activeElement
  return active === null || active === document.body
}

/** The title of the screen. */
export function focusTitle(): boolean {
  return focusOn(document.querySelector<HTMLElement>('main h1'))
}

/**
 * A ref for a control, and a function that gives it the focus after the next render. For when a
 * sheet closes and gives the focus back to a row that is about to go, such as a deleted one.
 */
export function useFocusLater<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [wanted, setWanted] = useState(0)
  useEffect(() => {
    if (wanted > 0) focusOn(ref.current)
  }, [wanted])
  const focusLater = () => {
    setWanted((n) => n + 1)
  }
  return [ref, focusLater] as const
}

/**
 * A sheet gives the focus back to the control that opened it. When saving or deleting took that
 * control away, the focus goes to the element with this id once the page has loaded again, instead
 * of to the top of the page.
 */
export function useReturnFocus(sheetOpen: boolean, loading: boolean, fallbackId: string) {
  const opener = useRef<{ element: HTMLElement; opened: boolean } | null>(null)
  useEffect(() => {
    const from = opener.current
    if (from === null) return
    if (sheetOpen) from.opened = true
    // An effect of the render before the sheet opened can run after the control was pressed, so
    // only let go of the control once its sheet was open and closed again.
    if (sheetOpen || loading || !from.opened) return
    opener.current = null
    if (focusLost() && !focusOn(from.element)) focusOn(document.getElementById(fallbackId))
  })
  return {
    remember() {
      const focused = document.activeElement
      opener.current =
        focused instanceof HTMLElement && focused !== document.body
          ? { element: focused, opened: false }
          : null
    },
  }
}

/**
 * For a part whose controls come and go by themselves, such as those of a photo that is being sent.
 * When the one with the focus goes, the focus goes to the place that `fallback` gives. Put the two
 * handlers on the element around those controls.
 */
export function useKeptFocus(fallback: () => HTMLElement | null) {
  const inside = useRef(false)
  useLayoutEffect(() => {
    if (!inside.current || !focusLost()) return
    inside.current = false
    focusOn(fallback())
  })
  return {
    onFocus: () => {
      inside.current = true
    },
    onBlur: (event: ReactFocusEvent<HTMLElement>) => {
      // Not when the control itself is going.
      if (event.target.isConnected) inside.current = false
    },
  }
}

// Try again goes away while it loads, and the focus with it. Until the answer is there, this
// remembers where it was.
let retry: { button: HTMLElement; part: HTMLElement | null; screen: HTMLElement | null } | null =
  null
const watch = new MutationObserver(afterRetry)

/** Try again was pressed. Its part of the screen is its section, its sheet, its band, or the screen. */
export function retryPressed(button: HTMLElement) {
  retry = {
    button,
    part: button.closest<HTMLElement>('section, dialog, .page-band'),
    screen: button.closest<HTMLElement>('dialog, main'),
  }
  watch.observe(document.body, { childList: true, subtree: true, characterData: true })
  document.addEventListener('focusin', focusMoved)
}

/** A new Try again, after the last one failed again, takes the focus back. */
export function retryShown(button: HTMLElement) {
  if (retry === null || !focusLost()) return
  // The same load can have failed in two places. The focus stays in the one where it was pressed.
  if (retry.part?.isConnected && !retry.part.contains(button)) return
  stopRetry()
  focusOn(button)
}

/** When it loaded, the focus goes to the heading of the part that loaded. */
function afterRetry() {
  if (retry === null || !focusLost()) return
  const part = [retry.part, retry.screen].find((element) => element?.isConnected)
  // Its screen or sheet has gone, and the focus with it.
  if (part === undefined || part === null) {
    stopRetry()
    return
  }
  // "Loading…" and the like, marked data-loading: the answer is not there yet. Another status,
  // such as the answer itself, does not hold the focus back.
  if (part.querySelector('[data-loading]') !== null) return
  stopRetry()
  if (!focusOn(heading(part))) focusTitle()
}

function heading(part: HTMLElement): HTMLElement | null {
  const named = part.getAttribute('aria-labelledby')
  const title = named === null ? null : document.getElementById(named)
  return title ?? part.querySelector('h1, h2')
}

/**
 * Whether a load that failed is trying again. Where nothing else shows while it loads, show that
 * it does with a LoadingState: Try again has gone, and the focus waits for the answer.
 */
export function useTryingAgain({ loading, error }: { loading: boolean; error: string | null }) {
  const [failed, setFailed] = useState(false)
  if (!loading && failed !== (error !== null)) setFailed(error !== null)
  return loading && failed
}

/** Someone, or something else, gave the focus a place. */
function focusMoved(event: FocusEvent) {
  if (event.target !== retry?.button) stopRetry()
}

function stopRetry() {
  retry = null
  watch.disconnect()
  document.removeEventListener('focusin', focusMoved)
}

/** What can hold the page in its place: what is read or pressed on every screen. */
const LANDMARKS = 'h1, h2, h3, a, button, input, select, textarea, li, tr, p, dt'

/**
 * While everything loads again because the app came back, nobody pressed anything, so the page stays
 * where it is. Called before that starts. Returns a function that stops it.
 *
 * - When the control that has the focus goes, such as an alert that is another one today, the focus
 *   goes to the heading of its part, or else to the title of the screen.
 * - When something above the window gets taller or shorter, the page scrolls along, so that what is
 *   in the window stays there. Not every browser does this by itself, or for every change. At the
 *   very top it does nothing, so that what is new there shows.
 */
export function keepPlace(): () => void {
  let held = placeOf(document.activeElement)
  const follow = (event: FocusEvent) => {
    held = placeOf(event.target)
  }
  const checkFocus = () => {
    if (held === null || held.element.isConnected || !focusLost()) return
    const { part } = held
    held = null
    if (part?.isConnected !== true || !focusOn(heading(part))) focusTitle()
  }

  // Where everything is on the page, so that scrolling meanwhile makes no difference.
  const measure = () =>
    [...document.querySelectorAll<HTMLElement>(`main :is(${LANDMARKS})`)].map((element) => ({
      element,
      top: element.getBoundingClientRect().top + window.scrollY,
    }))
  let places = measure()
  // Where the page was scrolled to. A page that gets shorter can be scrolled back by the browser
  // before this looks, so it is not read then.
  let from = window.scrollY
  const scrolled = () => {
    from = window.scrollY
  }
  const checkScroll = () => {
    const first = places.find(
      ({ element, top }) => element.isConnected && top >= from && top < from + window.innerHeight,
    )
    if (from > 0 && first !== undefined) {
      const moved = first.element.getBoundingClientRect().top + window.scrollY - first.top
      const to = from + moved
      if (Math.abs(to - window.scrollY) >= 1) window.scrollTo({ top: to, behavior: 'instant' })
    }
    places = measure()
    scrolled()
  }

  const check = () => {
    checkScroll()
    checkFocus()
  }
  // The browser would do its part of the scrolling on top of this.
  document.documentElement.style.setProperty('overflow-anchor', 'none')
  const changes = new MutationObserver(check)
  changes.observe(document.body, { childList: true, subtree: true, characterData: true })
  document.addEventListener('focusin', follow)
  window.addEventListener('scroll', scrolled)
  return () => {
    check()
    window.removeEventListener('scroll', scrolled)
    document.documentElement.style.removeProperty('overflow-anchor')
    changes.disconnect()
    document.removeEventListener('focusin', follow)
  }
}

function placeOf(element: EventTarget | null) {
  if (!(element instanceof HTMLElement) || element === document.body) return null
  return { element, part: element.closest<HTMLElement>('section, dialog') }
}

/**
 * For a sheet, called while it closes. The browser gives the focus back to what opened it. When
 * that went meanwhile, such as with a list that failed to load again, the focus goes to the
 * heading of the part the sheet belongs to.
 */
export function returnFocus(sheet: HTMLElement, opener: Element | null) {
  const part = sheet.parentElement?.closest<HTMLElement>('section')
  if (!part || opener === null || opener === document.body) return
  queueMicrotask(() => {
    if (opener.isConnected || !part.isConnected || !focusLost()) return
    if (!focusOn(heading(part))) focusTitle()
  })
}

import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { Link, Route, Switch, useLocation, useRouter } from 'wouter'
import { ButtonLink } from './components/Button.tsx'
import { EmptyLine } from './components/EmptyLine.tsx'
import { Icon } from './components/Icon.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { LoadingState } from './components/States.tsx'
import { entryOf, SCREENS, TABS } from './screens.ts'
import { useMediaQuery } from './useMediaQuery.ts'
import './components/Panel.css'
import './AppShell.css'

// Left out of the production build.
const ComponentsPage = import.meta.env.DEV ? lazy(() => import('./dev/ComponentsPage.tsx')) : null

/** Where the tab bar becomes the side menu. The same width as in AppShell.css. */
const MENU = '(min-width: 64rem)'

/**
 * The menu around every screen: tabs at the bottom on a phone and at the top on a tablet, and a
 * menu on the left at a desk. Only styles and one entry change between them, so what is typed, an
 * open sheet and the focus stay.
 */
export default function AppShell() {
  useScrollPositions()
  return (
    <div className="shell">
      <TabBar />
      <main className="page page--tabs">
        <Suspense fallback={<LoadingState />}>
          <Switch>
            {Object.entries(SCREENS).map(([path, Screen]) => (
              <Route key={path} path={path} component={Screen} />
            ))}
            {ComponentsPage && <Route path="/dev/components" component={ComponentsPage} />}
            <Route>
              <PageHeader title="Page not found" />
              <div className="panel">
                <EmptyLine>
                  There is nothing at this address.{' '}
                  <ButtonLink to="/" variant="quiet">
                    Go to Home
                  </ButtonLink>
                </EmptyLine>
              </div>
            </Route>
          </Switch>
        </Suspense>
      </main>
    </div>
  )
}

function TabBar() {
  const [location] = useLocation()
  const { parser } = useRouter()
  const menu = useMediaQuery(MENU)
  const bar = useRef<HTMLDivElement>(null)
  const longer = useLongerThanItsPlace(bar)
  const marked =
    // Not one of the screens, and only in the development build.
    import.meta.env.DEV && location === '/dev/components'
      ? '/more'
      : entryOf(location, menu, parser)
  return (
    <div ref={bar} className={longer ? 'tab-bar tab-bar--longer' : 'tab-bar'}>
      <span className="tab-bar__brand">Car Flip Tracker</span>
      <nav aria-label="Main">
        {TABS.filter(({ onlyInMenu }) => menu || onlyInMenu === undefined).map(
          ({ path, label, icon }) => (
            <Link
              key={path}
              to={path}
              className="tab"
              aria-current={path === marked ? 'page' : undefined}
            >
              <Icon path={icon} />
              {label}
            </Link>
          ),
        )}
      </nav>
    </div>
  )
}

/**
 * Whether the content of an element is higher than the element, kept up to date. For keeping the
 * scrolling in a side menu that scrolls: on one that does not, the same style would stop the page
 * from scrolling under the mouse.
 */
function useLongerThanItsPlace(ref: RefObject<HTMLElement | null>): boolean {
  const [longer, setLonger] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (element === null || typeof ResizeObserver !== 'function') return
    // Called once at the start. The content can also grow alone, such as with larger text.
    const observer = new ResizeObserver(() => {
      // Both are rounded, which can make a difference of 1 where everything fits.
      setLonger(element.scrollHeight > element.clientHeight + 1)
    })
    for (const each of [element, ...element.children]) observer.observe(each)
    return () => {
      observer.disconnect()
    }
  }, [ref])
  return longer
}

/**
 * Start a screen opened with a link at its top. Going back or forward to a screen returns to where
 * it was left. Every entry of the browser's history has a name for that, in its state.
 */
function useScrollPositions() {
  // A layout effect, so these listeners come before wouter's own. On popstate those draw the next
  // screen: the page gets another height, and the screen may replace its address. By then this must
  // know where the last one was left, and which entry this is.
  useLayoutEffect(() => {
    let path = window.location.pathname
    let entry = entryName() ?? newName()
    nameEntry(entry)
    let returning: Returning | null = null

    const leave = () => {
      // Left again before it was back at its place: that is still where it was left.
      const place = returning?.signal.aborted === false ? returning.place : window.scrollY
      sessionStorage.setItem(storageKey(entry), String(place))
      returning?.stop()
      returning = null
    }
    const handlePush = () => {
      leave()
      // A filter in the address is still the same screen.
      if (window.location.pathname !== path) window.scrollTo(0, 0)
      path = window.location.pathname
      // After scrolling: Chrome returns to the position the page has when the state is replaced.
      entry = newName()
      nameEntry(entry)
    }
    const handleReplace = () => {
      if (window.location.pathname !== path) returning?.stop()
      path = window.location.pathname
      // The same entry, but its state was replaced too.
      nameEntry(entry)
    }
    const handlePop = () => {
      leave()
      path = window.location.pathname
      entry = entryName() ?? newName()
      nameEntry(entry)
      const place = Number(sessionStorage.getItem(storageKey(entry)))
      if (place > 0) returning = returnTo(place)
    }
    // wouter sends these two events for every history.pushState and history.replaceState.
    window.addEventListener('pushState', handlePush)
    window.addEventListener('replaceState', handleReplace)
    window.addEventListener('popstate', handlePop)
    return () => {
      returning?.stop()
      window.removeEventListener('pushState', handlePush)
      window.removeEventListener('replaceState', handleReplace)
      window.removeEventListener('popstate', handlePop)
    }
  }, [])
}

const storageKey = (entry: string) => `scroll position ${entry}`

function entryName(): string | undefined {
  return (window.history.state as { entry?: string } | null)?.entry
}

const newName = () => Math.random().toString(36).slice(2)

/** Names the current entry of the history, unless it has that name. Its address stays the same. */
function nameEntry(entry: string) {
  if (entryName() === entry) return
  window.history.replaceState({ ...(window.history.state as object | null), entry }, '')
}

interface Returning {
  place: number
  /** Aborted once it is over: back at the place, or given up. */
  signal: AbortSignal
  stop: () => void
}

/**
 * Scroll to where the screen was left, as soon as it is tall enough again. Until it has loaded, it
 * stays there while parts above it grow. It is over once the person does something on the screen,
 * and a screen that stays shorter is left as it is.
 */
function returnTo(place: number): Returning {
  const over = new AbortController()
  const { signal } = over
  const stop = () => {
    over.abort()
  }
  const root = document.documentElement
  const end = () => root.scrollHeight - root.clientHeight
  const width = window.innerWidth
  let seen: { position: number; end: number } | null = null

  // Called once at the start, and then before the page is drawn at another height.
  const observer = new ResizeObserver(() => {
    if (signal.aborted) return
    // Turned on its side, the same position is another place.
    if (window.innerWidth !== width) {
      stop()
      return
    }
    // The end is a whole number, and the position may not be.
    if (end() >= place - 1) {
      window.scrollTo(0, place)
      if (document.querySelector('main [data-loading]') === null) stop()
    }
    seen = { position: window.scrollY, end: end() }
  })
  observer.observe(document.body)
  signal.addEventListener('abort', () => {
    observer.disconnect()
  })

  for (const action of ['pointerdown', 'wheel', 'keydown', 'click']) {
    window.addEventListener(action, stop, { capture: true, passive: true, signal })
  }
  // Scrolled in another way, such as with the scrollbar. When the page has another height, the
  // browser moved it.
  const handleScroll = () => {
    if (seen?.end === end() && Math.abs(window.scrollY - seen.position) > 1) stop()
  }
  window.addEventListener('scroll', handleScroll, { passive: true, signal })
  return { place, signal, stop }
}

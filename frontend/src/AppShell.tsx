import { lazy, Suspense, useEffect } from 'react'
import { Link, Route, Switch, useLocation } from 'wouter'
import { ButtonLink } from './components/Button.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { EmptyState, LoadingState } from './components/States.tsx'
import { SCREENS, TABS } from './screens.ts'
import './AppShell.css'

// Left out of the production build.
const ComponentsPage = import.meta.env.DEV ? lazy(() => import('./dev/ComponentsPage.tsx')) : null

/** The tabs around every screen: at the bottom on a phone, at the top on a wide screen. */
export default function AppShell() {
  useScrollToTop()
  return (
    <>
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
              <EmptyState
                title="There is nothing at this address"
                action={<ButtonLink to="/">Go to Home</ButtonLink>}
              />
            </Route>
          </Switch>
        </Suspense>
      </main>
    </>
  )
}

function TabBar() {
  const [location] = useLocation()
  return (
    <div className="tab-bar">
      <span className="tab-bar__brand">Car Flip Tracker</span>
      <nav aria-label="Main">
        {TABS.map(({ path, label, icon }) => {
          const current = location === path || (path !== '/' && location.startsWith(`${path}/`))
          return (
            <Link key={path} to={path} className="tab" aria-current={current ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={icon} />
              </svg>
              {label}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}

/** Start a newly opened screen at its top. Going back keeps the position the browser restores. */
function useScrollToTop() {
  useEffect(() => {
    let path = window.location.pathname
    const remember = () => {
      path = window.location.pathname
    }
    const handlePush = () => {
      if (window.location.pathname !== path) window.scrollTo(0, 0)
      remember()
    }
    // wouter sends this event for every history.pushState.
    window.addEventListener('pushState', handlePush)
    window.addEventListener('replaceState', remember)
    window.addEventListener('popstate', remember)
    return () => {
      window.removeEventListener('pushState', handlePush)
      window.removeEventListener('replaceState', remember)
      window.removeEventListener('popstate', remember)
    }
  }, [])
}

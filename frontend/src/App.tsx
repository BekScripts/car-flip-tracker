import { useCallback, useEffect, useState } from 'react'
import { fetchMe, type User } from './api/auth.ts'
import { describeError, onUnauthorized } from './api/client.ts'
import AppShell from './AppShell.tsx'
import { ErrorState, LoadingState } from './components/States.tsx'
import { ToastProvider } from './components/ToastProvider.tsx'
import LoginPage from './LoginPage.tsx'
import { SessionContext } from './session.ts'

type State =
  | { kind: 'checking' }
  | { kind: 'loggedOut' }
  | { kind: 'loggedIn'; user: User }
  | { kind: 'failed'; message: string }

/**
 * "/login" is not a screen, but password managers and old bookmarks open it. Once logged in, show
 * Home there instead, replacing the address so Back does not return to it.
 */
function leaveLoginAddress() {
  if (window.location.pathname === '/login') window.history.replaceState(null, '', '/')
}

export default function App() {
  const [state, setState] = useState<State>({ kind: 'checking' })
  const [attempt, setAttempt] = useState(0)

  const showLogin = useCallback(() => {
    setState({ kind: 'loggedOut' })
  }, [])

  useEffect(() => onUnauthorized(showLogin), [showLogin])

  useEffect(() => {
    const controller = new AbortController()
    fetchMe(controller.signal)
      .then((user) => {
        if (controller.signal.aborted) return
        if (user) leaveLoginAddress()
        setState(user ? { kind: 'loggedIn', user } : { kind: 'loggedOut' })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'failed', message: describeError(error) })
      })
    return () => {
      controller.abort()
    }
  }, [attempt])

  switch (state.kind) {
    case 'loggedOut':
      return (
        <LoginPage
          onLogin={(user) => {
            leaveLoginAddress()
            setState({ kind: 'loggedIn', user })
          }}
        />
      )
    case 'loggedIn':
      return (
        <SessionContext value={{ user: state.user, onLogout: showLogin }}>
          <ToastProvider>
            <AppShell />
          </ToastProvider>
        </SessionContext>
      )
    case 'checking':
      return (
        <main className="page">
          <h1>Car Flip Tracker</h1>
          <LoadingState />
        </main>
      )
    case 'failed':
      return (
        <main className="page">
          <h1>Car Flip Tracker</h1>
          <ErrorState
            title="Could not load the app"
            message={state.message}
            onRetry={() => {
              setState({ kind: 'checking' })
              setAttempt((n) => n + 1)
            }}
          />
        </main>
      )
  }
}

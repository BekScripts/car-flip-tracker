import { useCallback, useEffect, useState } from 'react'
import { fetchMe, type User } from './api/auth.ts'
import { describeError, onUnauthorized } from './api/client.ts'
import HomePage from './HomePage.tsx'
import LoginPage from './LoginPage.tsx'

type State =
  | { kind: 'checking' }
  | { kind: 'loggedOut' }
  | { kind: 'loggedIn'; user: User }
  | { kind: 'failed'; message: string }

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
            setState({ kind: 'loggedIn', user })
          }}
        />
      )
    case 'loggedIn':
      return <HomePage user={state.user} onLogout={showLogin} />
    case 'checking':
      return (
        <main className="page">
          <h1>Car Flip Tracker</h1>
          <div className="card card--loading" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            Loading…
          </div>
        </main>
      )
    case 'failed':
      return (
        <main className="page">
          <h1>Car Flip Tracker</h1>
          <div className="card card--error" role="alert">
            <strong>Could not load the app</strong>
            <p>{state.message}</p>
          </div>
          <button
            type="button"
            className="button"
            onClick={() => {
              setState({ kind: 'checking' })
              setAttempt((n) => n + 1)
            }}
          >
            Try again
          </button>
        </main>
      )
  }
}

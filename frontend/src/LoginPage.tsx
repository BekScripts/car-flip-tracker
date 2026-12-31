import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { logIn, type User } from './api/auth.ts'
import { ApiError, describeError } from './api/client.ts'
import { Button } from './components/Button.tsx'
import { ErrorState } from './components/States.tsx'
import './components/Form.css'
import './LoginPage.css'

function describeLoginError(error: unknown): string {
  if (!(error instanceof ApiError)) return describeError(error)
  switch (error.status) {
    case 401:
      return 'Wrong email or password.'
    case 403:
      return 'Logging in is not allowed from this address. Open the app at its APP_ORIGIN address.'
    case 422:
      return 'Enter a valid email address and password.'
    case 429: {
      const minutes = Math.ceil((error.retryAfterSeconds ?? 15 * 60) / 60)
      return `Too many failed attempts. Try again in ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`
    }
    default:
      return error.message
  }
}

export default function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  useEffect(() => {
    document.title = 'Car Flip Tracker'
  }, [])

  const [submitting, setSubmitting] = useState(false)
  // Set at once, so a second press or Enter in the same moment sends nothing either.
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(form: HTMLFormElement) {
    // Read the fields directly: password managers do not always trigger change events.
    const data = new FormData(form)
    sending.current = true
    setSubmitting(true)
    setError(null)
    try {
      onLogin(await logIn(data.get('email') as string, data.get('password') as string))
    } catch (caught) {
      setError(describeLoginError(caught))
      sending.current = false
      setSubmitting(false)
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sending.current) void submit(event.currentTarget)
  }

  return (
    <main className="page login">
      <div className="login__panel">
        <h1>Car Flip Tracker</h1>
        <form className="form" method="post" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              name="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </div>
          {error !== null && <ErrorState message={error} />}
          {/* Never disabled, so it keeps the focus when logging in fails. */}
          <Button type="submit" aria-disabled={submitting}>
            {submitting ? 'Logging in…' : 'Log in'}
          </Button>
        </form>
      </div>
    </main>
  )
}

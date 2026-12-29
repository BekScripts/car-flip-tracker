import { useState, type SubmitEvent } from 'react'
import { logIn, type User } from './api/auth.ts'
import { ApiError, describeError } from './api/client.ts'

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
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(form: HTMLFormElement) {
    // Read the fields directly: password managers do not always trigger change events.
    const data = new FormData(form)
    setSubmitting(true)
    setError(null)
    try {
      onLogin(await logIn(data.get('email') as string, data.get('password') as string))
    } catch (caught) {
      setError(describeLoginError(caught))
      setSubmitting(false)
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!submitting) void submit(event.currentTarget)
  }

  return (
    <main className="page">
      <h1>Car Flip Tracker</h1>
      <form className="form" method="post" onSubmit={handleSubmit}>
        <label className="field">
          Email
          <input
            type="email"
            name="email"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />
        </label>
        <label className="field">
          Password
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
        {error !== null && (
          <div className="card card--error" role="alert">
            {error}
          </div>
        )}
        <button type="submit" className="button" disabled={submitting}>
          {submitting ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </main>
  )
}

import { useState } from 'react'
import { logOut, type User } from './api/auth.ts'
import { describeError } from './api/client.ts'
import HealthStatus from './HealthStatus.tsx'

export default function HomePage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleLogout() {
    setLeaving(true)
    setError(null)
    try {
      await logOut()
      onLogout()
    } catch (caught) {
      setError(`You are still logged in. ${describeError(caught)}`)
      setLeaving(false)
    }
  }

  return (
    <main className="page">
      <h1>Car Flip Tracker</h1>
      <p className="account">
        Logged in as <strong>{user.email}</strong>
      </p>
      <HealthStatus />
      {error !== null && (
        <div className="card card--error" role="alert">
          {error}
        </div>
      )}
      <button
        type="button"
        className="button button--secondary"
        onClick={() => void handleLogout()}
        disabled={leaving}
      >
        {leaving ? 'Logging out…' : 'Log out'}
      </button>
    </main>
  )
}

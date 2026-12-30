import { useState } from 'react'
import { useLocation } from 'wouter'
import { logOut } from './api/auth.ts'
import { describeError } from './api/client.ts'
import { BidDefaultsSection } from './bids/BidDefaultsSection.tsx'
import { Button, ButtonLink } from './components/Button.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { ErrorState } from './components/States.tsx'
import HealthStatus from './HealthStatus.tsx'
import { useSession } from './session.ts'

export default function MorePage() {
  return (
    <>
      <PageHeader title="More" />
      <Account />
      <BidDefaultsSection />
      <section className="section">
        <h2>System status</h2>
        <HealthStatus />
      </section>
      {import.meta.env.DEV && (
        <section className="section">
          <h2>Development</h2>
          <ButtonLink to="/dev/components" variant="secondary">
            Every component
          </ButtonLink>
        </section>
      )}
    </>
  )
}

function Account() {
  const { user, onLogout } = useSession()
  const [, navigate] = useLocation()
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleLogout() {
    setLeaving(true)
    setError(null)
    try {
      await logOut()
      // The next login starts at Home, as it does when opening the app.
      navigate('/')
      onLogout()
    } catch (caught) {
      setError(`You are still logged in. ${describeError(caught)}`)
      setLeaving(false)
    }
  }

  return (
    <section className="section">
      <h2>Account</h2>
      <p className="account">
        Logged in as <strong>{user.email}</strong>
      </p>
      {error !== null && <ErrorState message={error} />}
      <Button variant="secondary" onClick={() => void handleLogout()} disabled={leaving}>
        {leaving ? 'Logging out…' : 'Log out'}
      </Button>
    </section>
  )
}

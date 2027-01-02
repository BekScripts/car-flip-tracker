import { useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { logOut } from './api/auth.ts'
import { describeError } from './api/client.ts'
import { BidDefaultsSection } from './bids/BidDefaultsSection.tsx'
import { Button, ButtonLink } from './components/Button.tsx'
import { Ledger, LedgerRow } from './components/Ledger.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { Panel } from './components/Panel.tsx'
import { ErrorState } from './components/States.tsx'
import HealthStatus from './HealthStatus.tsx'
import { useSession } from './session.ts'
import './MorePage.css'

export default function MorePage() {
  return (
    <div className="more">
      <PageHeader title="More" />
      <Account />
      <BidDefaultsSection />
      <Panel title="System status">
        <div className="section more__body">
          <HealthStatus />
        </div>
      </Panel>
      {import.meta.env.DEV && (
        <section className="section" aria-labelledby="development-title">
          <h2 id="development-title">Development</h2>
          <ButtonLink to="/dev/components" variant="secondary">
            Every component
          </ButtonLink>
        </section>
      )}
    </div>
  )
}

function Account() {
  const { user, onLogout } = useSession()
  const [, navigate] = useLocation()
  // Set at once, so a second press in the same moment sends nothing.
  const busy = useRef(false)
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleLogout() {
    if (busy.current) return
    busy.current = true
    setLeaving(true)
    setError(null)
    try {
      await logOut()
      // The next login starts at Home, as it does when opening the app.
      navigate('/')
      onLogout()
    } catch (caught) {
      setError(`You are still logged in. ${describeError(caught)}`)
      busy.current = false
      setLeaving(false)
    }
  }

  return (
    <Panel title="Account">
      <Ledger>
        <LedgerRow label="Logged in as">{user.email}</LedgerRow>
      </Ledger>
      <div className="section more__body">
        {error !== null && <ErrorState message={error} />}
        {/* Never disabled, so it keeps the focus when logging out fails. */}
        <Button variant="secondary" aria-disabled={leaving} onClick={() => void handleLogout()}>
          {leaving ? 'Logging out…' : 'Log out'}
        </Button>
      </div>
    </Panel>
  )
}

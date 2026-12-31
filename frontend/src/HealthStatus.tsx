import { useLoad } from './api/data.ts'
import { fetchHealth, type Health } from './api/health.ts'
import { Button } from './components/Button.tsx'
import { Icon } from './components/Icon.tsx'
import { Ledger, LedgerRow } from './components/Ledger.tsx'
import { ErrorState, LoadingState } from './components/States.tsx'
import { useSteadyRoom } from './useSteadyRoom.ts'

function HealthCard({ health }: { health: Health }) {
  const healthy = health.status === 'ok'
  // A problem is announced at once, with its icon and word.
  return (
    <div className="health" role={healthy ? 'status' : 'alert'}>
      <p className={healthy ? 'health__line' : 'health__line health__line--problem'}>
        {!healthy && <Icon name="warning" />}
        {healthy ? 'All systems healthy' : 'Database unavailable'}
      </p>
      <Ledger>
        <LedgerRow label="API">ok</LedgerRow>
        <LedgerRow label="Database">{health.database}</LedgerRow>
      </Ledger>
    </div>
  )
}

export default function HealthStatus() {
  const { data, error, loading, reload } = useLoad('health', fetchHealth)
  // At the end of the More screen, so a shorter page while it checks would move.
  const room = useSteadyRoom<HTMLDivElement>(loading)

  // Unlike other screens, an old answer is not worth showing here.
  return (
    <>
      <div ref={room}>
        {loading ? (
          <LoadingState label="Checking system status…" />
        ) : error !== null ? (
          <ErrorState title="API unreachable" message={error} />
        ) : (
          data && <HealthCard health={data} />
        )}
      </div>
      {/* Never disabled, so it keeps the focus while checking. Pressed again, it sends nothing. */}
      <Button
        variant="secondary"
        icon="retry"
        aria-disabled={loading}
        onClick={() => {
          if (!loading) reload()
        }}
      >
        Check again
      </Button>
    </>
  )
}

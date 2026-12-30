import { useLoad } from './api/data.ts'
import { fetchHealth, type Health } from './api/health.ts'
import { Button } from './components/Button.tsx'
import { ErrorState, LoadingState } from './components/States.tsx'

function HealthCard({ health }: { health: Health }) {
  const healthy = health.status === 'ok'
  return (
    <div
      className={healthy ? 'card card--ok' : 'card card--error'}
      role={healthy ? 'status' : 'alert'}
    >
      <strong>{healthy ? 'All systems healthy' : 'Database unavailable'}</strong>
      <dl className="facts">
        <dt>API</dt>
        <dd>ok</dd>
        <dt>Database</dt>
        <dd>{health.database}</dd>
      </dl>
    </div>
  )
}

export default function HealthStatus() {
  const { data, error, loading, reload } = useLoad('health', fetchHealth)

  // Unlike other screens, an old answer is not worth showing here.
  return (
    <>
      {loading ? (
        <LoadingState label="Checking system status…" />
      ) : error !== null ? (
        <ErrorState title="API unreachable" message={error} />
      ) : (
        data && <HealthCard health={data} />
      )}
      <Button variant="secondary" onClick={reload} disabled={loading}>
        Check again
      </Button>
    </>
  )
}

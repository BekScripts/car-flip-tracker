import { useCallback, useEffect, useState } from 'react'
import { describeError } from './api/client.ts'
import { fetchHealth, type Health } from './api/health.ts'

type State =
  | { kind: 'loading' }
  | { kind: 'loaded'; health: Health }
  | { kind: 'failed'; message: string }

function StatusCard({ state }: { state: State }) {
  if (state.kind === 'loading') {
    return (
      <div className="card card--loading" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        Checking system status…
      </div>
    )
  }
  if (state.kind === 'failed') {
    return (
      <div className="card card--error" role="alert">
        <strong>API unreachable</strong>
        <p>{state.message}</p>
      </div>
    )
  }
  const healthy = state.health.status === 'ok'
  return (
    <div
      className={healthy ? 'card card--ok' : 'card card--error'}
      role={healthy ? 'status' : 'alert'}
    >
      <strong>{healthy ? 'All systems healthy' : 'Database unavailable'}</strong>
      <dl>
        <dt>API</dt>
        <dd>ok</dd>
        <dt>Database</dt>
        <dd>{state.health.database}</dd>
      </dl>
    </div>
  )
}

export default function HealthStatus() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchHealth(controller.signal)
      .then((health) => {
        setState({ kind: 'loaded', health })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'failed', message: describeError(error) })
      })
    return () => {
      controller.abort()
    }
  }, [attempt])

  const retry = useCallback(() => {
    setState({ kind: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  return (
    <>
      <StatusCard state={state} />
      <button
        type="button"
        className="button"
        onClick={retry}
        disabled={state.kind === 'loading'}
      >
        Check again
      </button>
    </>
  )
}

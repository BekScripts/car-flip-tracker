export interface Health {
  status: 'ok' | 'error'
  database: 'ok' | 'unavailable'
}

const TIMEOUT_MS = 8000

function isHealth(value: unknown): value is Health {
  if (typeof value !== 'object' || value === null) return false
  const { status, database } = value as Record<string, unknown>
  return (
    (status === 'ok' || status === 'error') &&
    (database === 'ok' || database === 'unavailable')
  )
}

/** Fetch /api/health. Resolves with the body for 200 and 503; throws for anything else. */
export async function fetchHealth(signal?: AbortSignal): Promise<Health> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const response = await fetch('/api/health', {
    headers: { Accept: 'application/json' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (response.status !== 200 && response.status !== 503) {
    throw new Error(`Unexpected response from API (HTTP ${String(response.status)})`)
  }
  const body: unknown = await response.json()
  if (!isHealth(body)) throw new Error('Unexpected response body from API')
  return body
}

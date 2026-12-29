import { ApiError, request } from './client.ts'

export interface Health {
  status: 'ok' | 'error'
  database: 'ok' | 'unavailable'
}

function isHealth(value: unknown): value is Health {
  if (typeof value !== 'object' || value === null) return false
  const { status, database } = value as Record<string, unknown>
  return (
    (status === 'ok' || status === 'error') &&
    (database === 'ok' || database === 'unavailable')
  )
}

/** Fetch /api/health. Resolves with the body for 200 and 503; throws for anything else. */
export async function fetchHealth(signal: AbortSignal): Promise<Health> {
  const response = await request('/api/health', { signal })
  if (response.status !== 200 && response.status !== 503) throw new ApiError(response)
  const body: unknown = await response.json()
  if (!isHealth(body)) throw new Error('Unexpected response body from API')
  return body
}

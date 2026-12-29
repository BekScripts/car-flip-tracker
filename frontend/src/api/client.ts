const TIMEOUT_MS = 8000

/** An HTTP response the caller did not expect. */
export class ApiError extends Error {
  readonly status: number
  readonly retryAfterSeconds: number | null

  constructor(response: Response) {
    super(`Unexpected response from API (HTTP ${String(response.status)})`)
    this.name = 'ApiError'
    this.status = response.status
    const retryAfter = Number(response.headers.get('Retry-After') ?? NaN)
    this.retryAfterSeconds = Number.isFinite(retryAfter) ? retryAfter : null
  }
}

let handleUnauthorized: () => void = () => undefined

/** Set what happens when the API says we are not logged in. Returns a function that undoes it. */
export function onUnauthorized(handler: () => void): () => void {
  handleUnauthorized = handler
  return () => {
    handleUnauthorized = () => undefined
  }
}

interface RequestOptions extends RequestInit {
  headers?: Record<string, string>
}

/** Call the API with a timeout. A 401 means the session is gone, except when logging in. */
export async function request(path: string, init: RequestOptions = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const response = await fetch(path, {
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  })
  if (response.status === 401 && path !== '/api/auth/login') handleUnauthorized()
  return response
}

export function describeError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return 'The API did not respond in time.'
  }
  if (error instanceof TypeError) return 'Could not reach the API.'
  if (error instanceof Error) return error.message
  return 'Something went wrong.'
}

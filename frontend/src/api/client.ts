const TIMEOUT_MS = 8000
/** A photo or PDF takes longer, on a slow connection and for the server to convert it. */
const FILE_TIMEOUT_MS = 120_000

/** An HTTP response the caller did not expect. */
export class ApiError extends Error {
  readonly status: number
  readonly retryAfterSeconds: number | null
  /** What is wrong with each field, by its API name. The '' key is about the request as a whole. */
  readonly fieldErrors: Readonly<Record<string, string>>

  constructor(response: Response, body?: unknown) {
    const detail = typeof body === 'object' && body !== null && 'detail' in body ? body.detail : null
    super(
      typeof detail === 'string' && response.status < 500
        ? detail
        : `The server had a problem (HTTP ${String(response.status)}).`,
    )
    this.name = 'ApiError'
    this.status = response.status
    const retryAfter = Number(response.headers.get('Retry-After') ?? NaN)
    this.retryAfterSeconds = Number.isFinite(retryAfter) ? retryAfter : null
    this.fieldErrors = response.status === 422 ? readFieldErrors(detail) : {}
  }
}

/** Read FastAPI's validation errors: [{ loc: ['body', 'price_cents'], msg: 'Field required' }]. */
function readFieldErrors(detail: unknown): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!Array.isArray(detail)) return errors
  for (const item of detail as unknown[]) {
    if (typeof item !== 'object' || item === null || !('loc' in item) || !('msg' in item)) continue
    if (!Array.isArray(item.loc) || typeof item.msg !== 'string') continue
    const field = item.loc.slice(1).join('.')
    errors[field] ??= item.msg.replace(/^Value error, /, '')
  }
  return errors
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
  timeoutMs?: number
}

/** Call the API with a timeout. A 401 means the session is gone, except when logging in. */
export async function request(
  path: string,
  { timeoutMs = TIMEOUT_MS, ...init }: RequestOptions = {},
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const response = await fetch(path, {
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  })
  if (response.status === 401 && path !== '/api/auth/login') handleUnauthorized()
  return response
}

async function requestJson(path: string, init: RequestOptions): Promise<unknown> {
  const response = await request(path, init)
  if (!response.ok) {
    // The body explains the error, but a proxy in between may send something that is not JSON.
    throw new ApiError(response, await response.json().catch(() => undefined))
  }
  return response.status === 204 ? undefined : response.json()
}

export function getJson(path: string, signal: AbortSignal): Promise<unknown> {
  return requestJson(path, { signal })
}

export function sendJson(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<unknown> {
  if (body === undefined) return requestJson(path, { method })
  return requestJson(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Send a photo or PDF as it is. Its name goes in a header, since addresses are logged. */
export function sendFile(
  path: string,
  file: Blob,
  name: string,
  signal: AbortSignal,
): Promise<unknown> {
  return requestJson(path, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(name),
    },
    body: file,
    signal,
    timeoutMs: FILE_TIMEOUT_MS,
  })
}

/**
 * In plain words, without "try again": these also show after saving, and a save that timed out may
 * have worked, so saving again could record it twice.
 */
export function describeError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return 'The server did not respond in time.'
  }
  if (error instanceof TypeError) return 'Could not reach the server. Check the connection.'
  if (error instanceof Error) return error.message
  return 'Something went wrong.'
}

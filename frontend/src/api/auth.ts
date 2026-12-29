import { ApiError, request } from './client.ts'

export interface User {
  email: string
}

async function readUser(response: Response): Promise<User> {
  const body: unknown = await response.json()
  if (
    typeof body !== 'object' ||
    body === null ||
    !('email' in body) ||
    typeof body.email !== 'string'
  ) {
    throw new Error('Unexpected response body from API')
  }
  return { email: body.email }
}

/** The logged-in user, or null when not logged in. */
export async function fetchMe(signal: AbortSignal): Promise<User | null> {
  const response = await request('/api/auth/me', { signal })
  if (response.status === 401) return null
  if (!response.ok) throw new ApiError(response)
  return readUser(response)
}

export async function logIn(email: string, password: string): Promise<User> {
  const response = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) throw new ApiError(response)
  return readUser(response)
}

/** End the session. A 401 means it had already ended, which is just as good. */
export async function logOut(): Promise<void> {
  const response = await request('/api/auth/logout', { method: 'POST' })
  if (!response.ok && response.status !== 401) throw new ApiError(response)
}

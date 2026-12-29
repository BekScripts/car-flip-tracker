import { vi } from 'vitest'

export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

type Reply = () => Response | Promise<Response>

/** Replace fetch with canned replies, keyed by "METHOD /path". Change them between steps. */
export function stubApi(replies: Record<string, Reply>) {
  const fetchMock = vi.fn((path: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${path}`
    const reply = replies[key]
    if (!reply) return Promise.reject(new Error(`No reply set up for ${key}`))
    return Promise.resolve().then(reply)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

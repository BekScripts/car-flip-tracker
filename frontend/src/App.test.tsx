import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('App health status', () => {
  it('shows a loading state while the request is in flight', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)))

    render(<App />)

    expect(screen.getByRole('status').textContent).toContain('Checking system status')
    expect(screen.getByRole('button', { name: 'Check again' })).toHaveProperty('disabled', true)
  })

  it('shows healthy when the API and database are up', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse(200, { status: 'ok', database: 'ok' }))))

    render(<App />)

    expect(await screen.findByText('All systems healthy')).toBeDefined()
    expect(fetch).toHaveBeenCalledWith('/api/health', expect.anything())
  })

  it('shows database unavailable on a 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(jsonResponse(503, { status: 'error', database: 'unavailable' })),
      ),
    )

    render(<App />)

    expect((await screen.findByRole('alert')).textContent).toContain('Database unavailable')
  })

  it('shows an error when the API cannot be reached, and recovers on retry', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(200, { status: 'ok', database: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)

    render(<App />)

    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach the API.')

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))

    expect(await screen.findByText('All systems healthy')).toBeDefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shows an error for unexpected HTTP responses', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('Bad gateway', { status: 502 }))))

    render(<App />)

    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 502')
  })
})

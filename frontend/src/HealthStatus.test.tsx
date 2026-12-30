import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import HealthStatus from './HealthStatus.tsx'
import { jsonResponse } from './testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('HealthStatus', () => {
  it('shows a loading state while the request is in flight', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)))

    render(<HealthStatus />)

    expect(screen.getByRole('status').textContent).toContain('Checking system status')
    const button = screen.getByRole('button', { name: 'Check again' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button).toHaveProperty('disabled', false)
  })

  it('shows healthy when the API and database are up', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse(200, { status: 'ok', database: 'ok' }))))

    render(<HealthStatus />)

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

    render(<HealthStatus />)

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Database unavailableAPIokDatabaseunavailable')
    // With the warning icon, so the color only repeats it.
    expect(alert.querySelector('svg')).not.toBeNull()
  })

  it('shows API and Database in a ledger under the sentence when healthy', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse(200, { status: 'ok', database: 'ok' }))))

    render(<HealthStatus />)

    const status = (await screen.findByText('All systems healthy')).closest('[role="status"]')
    if (!(status instanceof HTMLElement)) throw new Error('Expected a status')
    expect(status.textContent).toBe('All systems healthyAPIokDatabaseok')
    expect(within(status).getAllByRole('term').map((term) => term.textContent)).toEqual([
      'API',
      'Database',
    ])
    expect(status.querySelector('svg')).toBeNull()
  })

  it('keeps the focus on Check again, sends nothing more while checking, and hides the old answer', async () => {
    let answer: (response: Response) => void = () => undefined
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { status: 'ok', database: 'ok' }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve
          }),
      )
    vi.stubGlobal('fetch', fetchMock)
    render(<HealthStatus />)
    await screen.findByText('All systems healthy')

    const button = screen.getByRole('button', { name: 'Check again' })
    button.focus()
    fireEvent.click(button)
    fireEvent.click(button)

    expect(screen.queryByText('All systems healthy')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Checking system status')
    expect(document.activeElement).toBe(button)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    answer(jsonResponse(503, { status: 'error', database: 'unavailable' }))
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-disabled')).toBe('false')
  })

  it('shows an error when the API cannot be reached, and recovers on retry', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(200, { status: 'ok', database: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)

    render(<HealthStatus />)

    expect((await screen.findByRole('alert')).textContent).toContain('Could not reach the server. Check the connection.')

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))

    expect(await screen.findByText('All systems healthy')).toBeDefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shows an error for unexpected HTTP responses', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('Bad gateway', { status: 502 }))))

    render(<HealthStatus />)

    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 502')
  })
})

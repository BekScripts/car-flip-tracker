import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { jsonResponse, stubApi } from './testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const EMAIL = 'a.made.up.owner.with.a.long.address@example.com'

const DEFAULTS = {
  auction_fee_basis_points: 1_000,
  auction_fee_fixed_cents: 10_000,
  target_profit_cents: null,
  target_profit_basis_points: 2_500,
}

function openMore(replies: Record<string, () => Response | Promise<Response>> = {}) {
  const all = {
    'GET /api/auth/me': () => jsonResponse(200, { email: EMAIL }),
    'GET /api/health': () => jsonResponse(200, { status: 'ok', database: 'ok' }),
    'GET /api/bid-defaults': () => jsonResponse(200, DEFAULTS),
    ...replies,
  }
  const fetchMock = stubApi(all)
  window.history.replaceState(null, '', '/more')
  render(<App />)
  return { replies: all, fetchMock }
}

const region = (name: string) => screen.findByRole('region', { name })

describe('the More screen', () => {
  it('has the account, bidding, system status and, in development, its section, in that order', async () => {
    openMore()

    const development = await region('Development')
    const parts = [
      await region('Account'),
      await region('Bidding'),
      await region('System status'),
      development,
    ]
    for (const [index, part] of parts.slice(1).entries()) {
      expect(parts[index]?.compareDocumentPosition(part)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    }
    expect(within(development).getByRole('link', { name: 'Every component' })).toBeDefined()
  })

  it('has each of the three in a panel, under its heading', async () => {
    openMore()

    for (const name of ['Account', 'Bidding', 'System status']) {
      const part = await region(name)
      expect(part.className).toBe('panel')
      expect(within(part).getByRole('heading', { level: 2 }).textContent).toBe(name)
    }
  })

  it('gives the focus to the heading of Bidding once Try again loads the defaults', async () => {
    const { replies } = openMore({
      'GET /api/bid-defaults': () => jsonResponse(500, { detail: 'Internal Server Error' }),
    })
    const bidding = await region('Bidding')
    const retry = await within(bidding).findByRole('button', { name: 'Try again' })
    retry.focus()

    replies['GET /api/bid-defaults'] = () => jsonResponse(200, DEFAULTS)
    fireEvent.click(retry)

    expect(await within(bidding).findByLabelText('Auction fee')).toBeDefined()
    await waitFor(() => {
      expect(document.activeElement).toBe(within(bidding).getByRole('heading', { level: 2 }))
    })
  })

  it('shows who is logged in in a ledger, then Log out', async () => {
    openMore()

    const account = await region('Account')
    const ledger = within(account).getByRole('term').closest('dl')
    expect(ledger?.textContent).toBe(`Logged in as${EMAIL}`)
    expect(within(account).getByRole('button', { name: 'Log out' })).toBeDefined()
  })

  it('keeps the focus on Log out when it fails, and a second press sends nothing', async () => {
    let answer: (response: Response) => void = () => undefined
    const pending = new Promise<Response>((resolve) => {
      answer = resolve
    })
    const { fetchMock } = openMore({ 'POST /api/auth/logout': () => pending })
    const account = await region('Account')
    const button = within(account).getByRole('button', { name: 'Log out' })
    button.focus()
    fireEvent.click(button)
    fireEvent.click(button)

    expect(button.textContent).toBe('Logging out…')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button)
    const logouts = () =>
      fetchMock.mock.calls.filter(([path]) => path === '/api/auth/logout').length
    expect(logouts()).toBe(1)

    answer(jsonResponse(500, { detail: 'Internal Server Error' }))
    expect((await within(account).findByRole('alert')).textContent).toContain(
      'You are still logged in.',
    )
    expect(button.textContent).toBe('Log out')
    expect(document.activeElement).toBe(button)
    expect(screen.getByText(EMAIL)).toBeDefined()
  })

  it('has the bid calculator as a row, then the note and every default field open', async () => {
    openMore()

    const bidding = await region('Bidding')
    const row = within(bidding).getByRole('link', { name: 'Bid calculator' })
    expect(row.textContent).toBe('Bid calculator')
    expect(row.getAttribute('href')).toBe('/bid')
    expect(bidding.textContent).toContain(
      'New estimates start from these. Estimates already saved for a car keep their own.',
    )
    expect(await within(bidding).findByLabelText('Auction fee')).toBeDefined()
    for (const label of ['Fixed auction fee', 'Target profit as', 'Target profit']) {
      expect(within(bidding).getByLabelText(label)).toBeDefined()
    }
    expect(within(bidding).getByRole('button', { name: 'Save defaults' })).toBeDefined()
  })

  it('shows a healthy system under its sentence, with API and Database', async () => {
    openMore()

    const status = await region('System status')
    await within(status).findByText('All systems healthy')
    expect(within(status).getAllByRole('term').map((term) => term.textContent)).toEqual([
      'API',
      'Database',
    ])
    expect(within(status).queryByRole('alert')).toBeNull()
    expect(within(status).getByRole('button', { name: 'Check again' })).toBeDefined()
  })

  it('announces a problem at once, with its icon, and checks again', async () => {
    const { replies } = openMore({
      'GET /api/health': () => jsonResponse(503, { status: 'error', database: 'unavailable' }),
    })

    const status = await region('System status')
    const alert = await within(status).findByRole('alert')
    expect(alert.textContent).toBe('Database unavailableAPIokDatabaseunavailable')
    expect(alert.querySelector('svg')).not.toBeNull()

    replies['GET /api/health'] = () => jsonResponse(200, { status: 'ok', database: 'ok' })
    fireEvent.click(within(status).getByRole('button', { name: 'Check again' }))
    await waitFor(() => {
      expect(within(status).queryByRole('alert')).toBeNull()
    })
    expect(await within(status).findByText('All systems healthy')).toBeDefined()
  })

  it('says when the API cannot be reached', async () => {
    openMore({ 'GET /api/health': () => Promise.reject(new TypeError('Failed to fetch')) })

    const status = await region('System status')
    const alert = await within(status).findByRole('alert')
    expect(alert.textContent).toContain('API unreachable')
  })
})

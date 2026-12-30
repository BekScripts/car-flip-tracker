import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { jsonResponse, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const YEAR = {
  year: 2026,
  total_cents: 0,
  months: [],
  categories: [],
  payments: [],
}

function openBusiness(overheadYear: () => Response = () => jsonResponse(200, YEAR)) {
  stubApi({
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/overhead/year': overheadYear,
  })
  window.history.replaceState(null, '', '/business')
  render(<App />)
}

const downloads = () => screen.getByRole('region', { name: 'Downloads' })

const links = () =>
  within(downloads())
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href'), link.hasAttribute('download')])

const filesOf = (year: number) => {
  const shown = String(year)
  return [
    [`Cars sold ${shown}`, `/api/export/cars.csv?year=${shown}`, true],
    [`Overhead ${shown}`, `/api/export/overhead.csv?year=${shown}`, true],
    [`Transactions ${shown}`, `/api/export/transactions.csv?year=${shown}`, true],
    ['All data', '/api/export/data.json', true],
  ]
}

describe('the downloads on the business tab', () => {
  it('download the year first shown, and send it, so a page left open stays on it', async () => {
    openBusiness()

    expect(await screen.findByRole('link', { name: 'Cars sold 2026' })).toBeDefined()
    expect(links()).toEqual(filesOf(2026))
    expect(within(downloads()).queryByRole('button', { name: /2027/ })).toBeNull()
  })

  it('download the files of an earlier year, and of the first one again', async () => {
    openBusiness()

    fireEvent.click(await screen.findByRole('button', { name: '‹ 2025' }))
    expect(links()).toEqual(filesOf(2025))
    fireEvent.click(screen.getByRole('button', { name: '‹ 2024' }))
    expect(links()).toEqual(filesOf(2024))

    fireEvent.click(screen.getByRole('button', { name: '2025 ›' }))
    expect(links()).toEqual(filesOf(2025))
    fireEvent.click(screen.getByRole('button', { name: '2026 ›' }))
    expect(links()).toEqual(filesOf(2026))
  })

  it('show no year and send none when the overhead does not load', async () => {
    const failure = vi.fn(() => jsonResponse(500, { detail: 'Internal Server Error' }))
    openBusiness(failure)

    await waitFor(() => {
      expect(failure).toHaveBeenCalled()
    })
    // Let the failed response be read, so the links are checked after it, not while loading.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(links()).toEqual([
      ['Cars sold', '/api/export/cars.csv', true],
      ['Overhead', '/api/export/overhead.csv', true],
      ['Transactions', '/api/export/transactions.csv', true],
      ['All data', '/api/export/data.json', true],
    ])
    expect(within(downloads()).queryByRole('group', { name: 'Year' })).toBeNull()
  })
})

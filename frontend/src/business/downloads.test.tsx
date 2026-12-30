import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

function openBusiness() {
  stubApi({
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/overhead/year': () => jsonResponse(200, YEAR),
  })
  window.history.replaceState(null, '', '/business')
  render(<App />)
}

const downloads = () => screen.getByRole('region', { name: 'Downloads' })

const links = () =>
  within(downloads())
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href'), link.hasAttribute('download')])

describe('the downloads on the business tab', () => {
  it('download this year’s files and all data', async () => {
    openBusiness()

    expect(await screen.findByRole('link', { name: 'Cars sold 2026' })).toBeDefined()
    expect(links()).toEqual([
      ['Cars sold 2026', '/api/export/cars.csv', true],
      ['Overhead 2026', '/api/export/overhead.csv', true],
      ['Transactions 2026', '/api/export/transactions.csv', true],
      ['All data', '/api/export/data.json', true],
    ])
    expect(within(downloads()).queryByRole('button', { name: /2027/ })).toBeNull()
  })

  it('download the files of an earlier year', async () => {
    openBusiness()

    fireEvent.click(await screen.findByRole('button', { name: '‹ 2025' }))
    fireEvent.click(screen.getByRole('button', { name: '‹ 2024' }))

    expect(links()).toEqual([
      ['Cars sold 2024', '/api/export/cars.csv?year=2024', true],
      ['Overhead 2024', '/api/export/overhead.csv?year=2024', true],
      ['Transactions 2024', '/api/export/transactions.csv?year=2024', true],
      ['All data', '/api/export/data.json', true],
    ])

    fireEvent.click(screen.getByRole('button', { name: '2025 ›' }))
    fireEvent.click(screen.getByRole('button', { name: '2026 ›' }))

    expect(links()[0]).toEqual(['Cars sold 2026', '/api/export/cars.csv', true])
  })
})

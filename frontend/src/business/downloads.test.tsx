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
    'GET /api/dealer-count': () =>
      jsonResponse(200, { today: '2026-12-30', first_day: '2025-12-30', count: 0, cars: [] }),
    'GET /api/dealer-license': () => jsonResponse(200, { number: null, expiry_date: null }),
  })
  window.history.replaceState(null, '', '/business')
  render(<App />)
}

const downloads = () => screen.getByRole('region', { name: 'Downloads' })

/** Each download's name for a screen reader, address, and whether it downloads. */
const links = () =>
  within(downloads())
    .getAllByRole('link')
    .map((link) => [
      link.getAttribute('aria-label'),
      link.getAttribute('href'),
      link.hasAttribute('download'),
    ])

const filesOf = (year: number) => {
  const shown = String(year)
  return [
    [`Download Cars sold ${shown}`, `/api/export/cars.csv?year=${shown}`, true],
    [`Download Overhead ${shown}`, `/api/export/overhead.csv?year=${shown}`, true],
    [`Download Transactions ${shown}`, `/api/export/transactions.csv?year=${shown}`, true],
    ['Download All data', '/api/export/data.json', true],
  ]
}

/** Each row: the file and what is in it, then its button. */
const rows = () =>
  within(downloads())
    .getAllByRole('listitem')
    .map((row) => row.textContent)

describe('the downloads on the business tab', () => {
  it('download the year first shown, and send it, so a page left open stays on it', async () => {
    openBusiness()

    expect(await screen.findByRole('link', { name: 'Download Cars sold 2026' })).toBeDefined()
    expect(links()).toEqual(filesOf(2026))
    expect(within(downloads()).queryByRole('button', { name: /2027/ })).toBeNull()
    expect(rows()).toEqual([
      'Cars sold 2026Each car sold, with its sale price, costs and profitDownload',
      'Overhead 2026Each payment not tied to one car, up to todayDownload',
      'Transactions 2026Every amount paid or receivedDownload',
      'All dataEverything you entered, as JSON, to keep a copy or take it elsewhere. Without your' +
        ' password.Download',
    ])
    expect(downloads().textContent).toContain(
      'CSV files for the accountant. They open in Excel, Numbers and Google Sheets.',
    )
  })

  it('put the year above the three files of a year, and All data apart from them', async () => {
    openBusiness()

    const year = await screen.findByRole('group', { name: 'Year' })
    const [files, allData] = within(downloads()).getAllByRole('list')
    if (!files || !allData) throw new Error('Expected two lists')
    expect(within(files).getAllByRole('listitem')).toHaveLength(3)
    expect(within(allData).getAllByRole('listitem')).toHaveLength(1)
    expect(within(allData).getByRole('link').getAttribute('aria-label')).toBe('Download All data')
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(year, files)).toBe(true)
    expect(follows(files, allData)).toBe(true)
  })

  it('keep the focus on the earlier year when the next one goes away at this year', async () => {
    openBusiness()

    fireEvent.click(await screen.findByRole('button', { name: '‹ 2025' }))
    const next = screen.getByRole('button', { name: '2026 ›' })
    next.focus()
    fireEvent.click(next)

    expect(screen.queryByRole('button', { name: '2026 ›' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '‹ 2025' }))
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
      ['Download Cars sold', '/api/export/cars.csv', true],
      ['Download Overhead', '/api/export/overhead.csv', true],
      ['Download Transactions', '/api/export/transactions.csv', true],
      ['Download All data', '/api/export/data.json', true],
    ])
    expect(within(downloads()).queryByRole('group', { name: 'Year' })).toBeNull()
  })
})

describe('the overhead row on the business tab', () => {
  it('still opens the overhead when the total fails, and says so with Try again', async () => {
    let fail = true
    openBusiness(() =>
      fail ? jsonResponse(500, { detail: 'Internal Server Error' }) : jsonResponse(200, YEAR),
    )

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load this year’s overhead')
    const row = screen.getByRole('link', { name: /^Overhead/ })
    expect(row.getAttribute('href')).toBe('/business/overhead')
    expect(row.textContent).not.toContain('$')

    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('link', { name: /Overhead.*\$0\.00.*2026/ })).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(links()).toEqual(filesOf(2026))
  })
})

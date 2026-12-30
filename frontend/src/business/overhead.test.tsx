import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Overhead, OverheadYear } from '../api/overhead.ts'
import App from '../App.tsx'
import { jsonResponse, stubApi } from '../testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const loggedIn = () => jsonResponse(200, { email: 'owner@example.com' })

/** Insurance, $120.00 every month from January 10, and $150.00 from July 10 on. */
const INSURANCE: Overhead = {
  id: 1,
  date: '2026-01-10',
  category: 'insurance',
  description: null,
  vendor: 'Progressive',
  amount_cents: 12_000,
  repeat: 'monthly',
  end_date: null,
  amount_changes: [{ id: 5, starts_on: '2026-07-10', amount_cents: 15_000 }],
  amount_now_cents: 15_000,
  next_date: '2027-01-10',
  created_at: '2026-01-10T15:00:00Z',
  updated_at: '2026-01-10T15:00:00Z',
}

const JACK: Overhead = {
  ...INSURANCE,
  id: 2,
  date: '2026-06-01',
  category: 'tools_equipment',
  description: 'Floor jack',
  vendor: 'Harbor Freight',
  amount_cents: 89_900,
  repeat: null,
  amount_changes: [],
  amount_now_cents: 89_900,
  next_date: null,
}

const months = (cents: number[]) => cents.map((total, i) => ({ month: i + 1, total_cents: total }))

const YEAR: OverheadYear = {
  year: 2026,
  total_cents: 6 * 12_000 + 6 * 15_000 + 89_900,
  months: months([
    ...Array<number>(5).fill(12_000),
    12_000 + 89_900,
    ...Array<number>(6).fill(15_000),
  ]),
  categories: [
    { category: 'insurance', total_cents: 162_000 },
    { category: 'tools_equipment', total_cents: 89_900 },
  ],
  payments: [
    {
      overhead_id: 1,
      date: '2026-12-10',
      category: 'insurance',
      description: null,
      vendor: 'Progressive',
      amount_cents: 15_000,
      repeat: 'monthly',
    },
    {
      overhead_id: 2,
      date: '2026-06-01',
      category: 'tools_equipment',
      description: 'Floor jack',
      vendor: 'Harbor Freight',
      amount_cents: 89_900,
      repeat: null,
    },
  ],
}

const EMPTY_YEAR: OverheadYear = {
  year: 2025,
  total_cents: 0,
  months: months(Array<number>(12).fill(0)),
  categories: [],
  payments: [],
}

function openOverhead() {
  const replies: Record<string, () => Response> = {
    'GET /api/auth/me': loggedIn,
    'GET /api/overhead/year': () => jsonResponse(200, YEAR),
    'GET /api/overhead/year?year=2025': () => jsonResponse(200, EMPTY_YEAR),
    'GET /api/overhead': () => jsonResponse(200, [INSURANCE, JACK]),
  }
  const fetchMock = stubApi(replies)
  window.history.replaceState(null, '', '/business/overhead')
  render(<App />)
  return { replies, fetchMock }
}

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

/** The JSON body of the last request like "POST /api/overhead". */
function sentBody(fetchMock: ReturnType<typeof stubApi>, request: string): unknown {
  const [method, path] = request.split(' ')
  const call = fetchMock.mock.calls
    .filter(([callPath, init]) => callPath === path && (init?.method ?? 'GET') === method)
    .at(-1)
  return JSON.parse(call?.[1]?.body as string)
}

describe('the business tab', () => {
  it('leads to the overhead, with this year’s total', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/overhead/year': () => jsonResponse(200, YEAR),
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('link', { name: 'Business' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Business' })).toBeDefined()
    const link = await screen.findByRole('link', { name: /Overhead.*\$2,519\.00.*2026/ })
    expect(link.getAttribute('href')).toBe('/business/overhead')
  })
})

describe('the overhead screen', () => {
  it('shows the year’s totals, what was paid and what repeats', async () => {
    openOverhead()

    expect(await screen.findByText('Overhead 2026')).toBeDefined()
    expect(screen.getByText('Overhead 2026').closest('dl')?.textContent).toContain('$2,519.00')
    expect(screen.getByRole('region', { name: 'By category' }).textContent).toBe(
      'By categoryInsurance$1,620.00Tools and equipment$899.00',
    )
    const byMonth = screen.getByRole('region', { name: 'By month' }).textContent
    expect(byMonth).toContain('Jun$1,019.00')
    expect(byMonth).toContain('Jul$150.00')
    const paid = within(screen.getByRole('region', { name: 'Paid in 2026' })).getAllByRole('button')
    expect(paid.map((row) => row.textContent)).toEqual([
      'InsuranceProgressive · Dec 10, 2026 · Every month$150.00',
      'Floor jackTools and equipment · Harbor Freight · Jun 1, 2026$899.00',
    ])
    expect(
      await screen.findByRole('button', { name: /Insurance.*Every month · next Jan 10, 2027/ }),
    ).toBeDefined()
  })

  it('goes to other years', async () => {
    const { fetchMock } = openOverhead()

    fireEvent.click(await screen.findByRole('button', { name: '‹ 2025' }))

    expect(await screen.findByText('Nothing paid this year')).toBeDefined()
    expect(screen.getByText('Overhead 2025')).toBeDefined()
    const asked = fetchMock.mock.calls.map(([path]) => path)
    expect(asked).toContain('/api/overhead/year?year=2025')
    fireEvent.click(screen.getByRole('button', { name: '2026 ›' }))
    expect(await screen.findByText('Overhead 2026')).toBeDefined()
    expect(screen.queryByRole('button', { name: '2027 ›' })).toBeNull()
  })

  it('adds a repeating cost with an end date', async () => {
    const { replies, fetchMock } = openOverhead()
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    const sheet = screen.getByRole('dialog', { name: 'Add overhead' })
    await waitFor(() => {
      expect(document.activeElement).toBe(within(sheet).getByLabelText('Amount'))
    })

    type('Amount', '500')
    type('Category', 'rent_lot')
    type('Description', 'Lot rent')
    type('Date', '2026-01-31')
    expect(within(sheet).queryByLabelText('End date')).toBeNull()
    type('Repeats', 'monthly')
    expect(within(sheet).getByLabelText('First date')).toBeDefined()
    type('End date', '2026-05-31')
    replies['POST /api/overhead'] = () => jsonResponse(201, { ...INSURANCE, id: 3 })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Added $500.00 of overhead')).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sentBody(fetchMock, 'POST /api/overhead')).toEqual({
      date: '2026-01-31',
      category: 'rent_lot',
      description: 'Lot rent',
      vendor: '',
      repeat: 'monthly',
      end_date: '2026-05-31',
      amount_cents: 50_000,
    })
  })

  it('changes a repeating amount from a date on, without changing it from the start', async () => {
    const { replies, fetchMock } = openOverhead()
    fireEvent.click(
      await screen.findByRole('button', { name: /Insurance.*Every month · next Jan 10, 2027/ }),
    )
    const sheet = screen.getByRole('dialog', { name: 'Edit overhead' })

    // Only a change from a date on: the first amount cannot be typed over here.
    expect(within(sheet).queryByLabelText('Amount')).toBeNull()
    const amounts = within(sheet).getByRole('region', { name: 'Amounts' })
    expect(within(amounts).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      '$120.00From Jan 10, 2026, the first amount',
      '$150.00From Jul 10, 2026Remove',
    ])

    type('New amount', '165')
    type('From', '2027-01-10')
    replies['POST /api/overhead/1/amounts'] = () =>
      jsonResponse(200, {
        ...INSURANCE,
        amount_changes: [
          ...INSURANCE.amount_changes,
          { id: 6, starts_on: '2027-01-10', amount_cents: 16_500 },
        ],
      })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Change the amount' }))

    expect(
      await within(sheet).findByText('Changed the amount. The payments before it keep theirs.'),
    ).toBeDefined()
    expect(within(amounts).getByText('From Jan 10, 2027')).toBeDefined()
    expect(sentBody(fetchMock, 'POST /api/overhead/1/amounts')).toEqual({
      starts_on: '2027-01-10',
      amount_cents: 16_500,
    })

    replies['PATCH /api/overhead/1'] = () => jsonResponse(200, INSURANCE)
    type('Vendor', 'Geico')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved the overhead')).toBeDefined()
    // Saving the rest does not send the first amount.
    expect(sentBody(fetchMock, 'PATCH /api/overhead/1')).not.toHaveProperty('amount_cents')
  })

  it('deletes a cost, and Undo adds it back with its amount changes', async () => {
    const { replies, fetchMock } = openOverhead()
    fireEvent.click(
      await screen.findByRole('button', { name: /Insurance.*Every month · next Jan 10, 2027/ }),
    )
    const sheet = screen.getByRole('dialog', { name: 'Edit overhead' })
    expect(sheet.textContent).toContain('Deleting it takes away every payment, past ones too.')

    replies['DELETE /api/overhead/1'] = () => new Response(null, { status: 204 })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete overhead' }))
    expect(await screen.findByText('Deleted Insurance')).toBeDefined()

    replies['POST /api/overhead'] = () => jsonResponse(201, { ...INSURANCE, id: 9 })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    await waitFor(() => {
      expect(sentBody(fetchMock, 'POST /api/overhead')).toEqual({
        date: '2026-01-10',
        category: 'insurance',
        description: '',
        vendor: 'Progressive',
        amount_cents: 12_000,
        repeat: 'monthly',
        end_date: null,
        amount_changes: [{ starts_on: '2026-07-10', amount_cents: 15_000 }],
      })
    })
  })
})

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Alert } from './api/alerts.ts'
import App from './App.tsx'
import { jsonResponse } from './testing.ts'
import {
  awayFor,
  awayInHistoryFor,
  leaveApp,
  passMinutes,
  returnToApp,
  setClock,
  settle,
  startServer,
  stopServer,
  type Records,
} from './testing-server.ts'

// The phone keeps the app open for days. Back in view after a while, everything on screen loads
// again, and what the owner was doing stays as it was.

beforeEach(() => {
  setClock('2026-12-30T10:00:00')
})

afterEach(async () => {
  returnToApp()
  await stopServer()
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

async function open(path: string, changes: Partial<Records> = {}) {
  const server = startServer(changes)
  window.history.replaceState(null, '', path)
  render(<App />)
  await settle()
  server.taken()
  return server
}

const HOME = ['GET /api/alerts', 'GET /api/loans', 'GET /api/summary']
const offline = () => new TypeError('Failed to fetch')
const COMING_BACK = 'Loading the latest figures…'

const auction: Alert = {
  kind: 'auction_soon',
  date: '2026-12-31',
  amount_cents: null,
  car: { id: 1, name: '2018 Toyota Camry' },
  loan: null,
}
const title: Alert = { ...auction, kind: 'title', date: '2026-12-20' }
const overdue: Alert = {
  kind: 'loan_overdue',
  date: null,
  amount_cents: 86500,
  car: null,
  loan: { id: 5, lender: 'Westlake Floor Plan' },
}

describe('when the app comes back into view', () => {
  it('loads nothing again after 4 minutes', async () => {
    const server = await open('/')
    awayFor(4)
    await settle()
    expect(server.taken()).toEqual([])
  })

  it('loads everything on screen again after 5 minutes, each once', async () => {
    const server = await open('/')
    awayFor(5)
    await settle()
    expect(server.taken().sort()).toEqual(HOME)
  })

  it('loads everything again after a minute over midnight', async () => {
    setClock('2026-12-30T23:59:30')
    const server = await open('/')
    awayFor(1)
    await settle()
    expect(server.taken().sort()).toEqual(HOME)
  })

  it('loads nothing again after a minute of the same day', async () => {
    const server = await open('/')
    awayFor(1)
    await settle()
    expect(server.taken()).toEqual([])
  })

  it('counts from when it left, also when it leaves and comes back again', async () => {
    const server = await open('/')
    for (let i = 0; i < 3; i++) {
      awayFor(3)
      await settle()
    }
    expect(server.taken()).toEqual([])
    awayFor(6)
    awayFor(1)
    await settle()
    expect(server.taken().sort()).toEqual(HOME)
  })

  it('counts a page kept by the browser, and loads once for all the events of one return', async () => {
    const server = await open('/')
    awayInHistoryFor(4)
    await settle()
    expect(server.taken()).toEqual([])

    awayInHistoryFor(5)
    act(() => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await settle()
    expect(server.taken().sort()).toEqual(HOME)
  })

  it('counts a page kept by the browser that only reports leaving and showing the page', async () => {
    const server = await open('/')
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    })
    passMinutes(5)
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await settle()
    expect(server.taken().sort()).toEqual(HOME)
  })

  it('asks once for what two parts of the screen need', async () => {
    const server = await open('/cars/1')
    fireEvent.click(screen.getByRole('button', { name: 'Mark as sold' }))
    await settle()
    server.taken()
    awayFor(5)
    await settle()
    const asked = server.taken()
    expect(asked).toContain('GET /api/cars/1')
    expect(asked).toContain('GET /api/cars/1/results')
    expect(asked).toHaveLength(new Set(asked).size)
  })

  it('loads nothing in the background, and has no timer while it stays open', async () => {
    const intervals = vi.spyOn(window, 'setInterval')
    const server = await open('/')
    passMinutes(60 * 24)
    await settle()
    leaveApp()
    passMinutes(60 * 24)
    await settle()
    expect(server.taken()).toEqual([])
    expect(intervals).not.toHaveBeenCalled()
    intervals.mockRestore()
  })

  it('waits with the first load of a screen opened in the background', async () => {
    const server = startServer()
    leaveApp()
    render(<App />)
    await settle()
    expect(server.taken().filter((request) => !request.includes('/auth/'))).toEqual([])
    returnToApp()
    await settle()
    expect(server.taken().filter((request) => !request.includes('/auth/')).sort()).toEqual(HOME)
    expect(screen.getByRole('list', { name: 'Cars by stage' })).toBeDefined()
  })

  it('shows on Home a payment that became overdue meanwhile, without a touch', async () => {
    const server = await open('/')
    expect(screen.queryByText(/overdue/i)).toBeNull()
    leaveApp()
    // The next morning.
    passMinutes(22 * 60)
    server.db.alerts = { alerts: [overdue], snoozed: [] }
    server.db.moneyTiedUp = 700000
    returnToApp()
    await settle()
    expect(screen.getByRole('heading', { name: 'To do 1' })).toBeDefined()
    expect(document.body.textContent).toMatch(/overdue/i)
    expect(document.body.textContent).toContain('$7,000.00')
    expect(document.body.textContent).not.toContain('$6,400.00')
  })

  it('says that it loads while the old figures are still there, and not otherwise', async () => {
    const server = await open('/')
    server.hold({ reads: true })
    awayFor(5)
    expect(screen.getByText(COMING_BACK).closest('[role=status]')).not.toBeNull()
    expect(document.body.textContent).toContain('$6,400.00')
    await server.release()
    expect(screen.queryByText(COMING_BACK)).toBeNull()
    awayFor(1)
    expect(screen.queryByText(COMING_BACK)).toBeNull()
  })

  it('says so when loading again failed, and Try again loads', async () => {
    const server = await open('/')
    server.db.moneyTiedUp = 700000
    server.answerWith(offline)
    awayFor(5)
    await settle()
    expect(screen.queryByText(COMING_BACK)).toBeNull()
    expect(screen.getAllByRole('alert')[0]?.textContent).toContain('Could not load')

    server.answerWith(null)
    const [button] = screen.getAllByRole('button', { name: 'Try again' })
    if (button) fireEvent.click(button)
    await settle()
    expect(document.body.textContent).toContain('$7,000.00')
  })

  it('says so at the bottom too, since the part that failed can be out of the window', async () => {
    const server = await open('/')
    server.db.moneyTiedUp = 700000
    server.answerWith(offline)
    awayFor(5)
    await settle()
    const toast = () => screen.queryByText('Could not load the latest figures.')?.parentElement
    expect(toast()?.closest('[role=status]')).not.toBeNull()

    // All of it loads again, once, and the focus does not go with the button.
    server.taken()
    server.answerWith(null)
    const again = within(toast() ?? document.body).getByRole('button', { name: 'Try again' })
    again.focus()
    fireEvent.click(again)
    await settle()
    expect(server.taken().sort()).toEqual(HOME)
    expect(toast()).toBeUndefined()
    expect(document.body.textContent).toContain('$7,000.00')
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })

  it('can be told that it is known, and says it again the next time', async () => {
    const server = await open('/')
    server.answerWith(offline)
    awayFor(5)
    await settle()
    const text = 'Could not load the latest figures.'
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText(text)).toBeNull()
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
    awayFor(5)
    await settle()
    expect(screen.getByText(text)).toBeDefined()
  })

  it('stops saying so once the part that failed has loaded', async () => {
    const server = await open('/cars')
    server.answerWith(offline)
    awayFor(5)
    await settle()
    server.answerWith(null)
    // The one of the list itself.
    const [button] = screen.getAllByRole('button', { name: 'Try again' })
    if (button) fireEvent.click(button)
    await settle()
    expect(screen.queryByText('Could not load the latest figures.')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each(['/cars', '/cars/1', '/loans', '/loans/5', '/business/overhead', '/business/car-count'])(
    'says so on %s when loading again failed',
    async (path) => {
      const server = await open(path)
      server.answerWith(offline)
      awayFor(5)
      await settle()
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
      expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0)
    },
  )

  it('goes to the login page when the session has ended', async () => {
    const server = await open('/')
    server.answerWith(() => jsonResponse(401, { detail: 'Not logged in' }))
    awayFor(60)
    await settle()
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDefined()
  })
})

describe('coming back in the middle of something', () => {
  it('keeps a typed amount in an open sheet, and the focus in its field', async () => {
    const server = await open('/cars/1')
    fireEvent.click(screen.getByRole('button', { name: /Brake pads/ }))
    const amount = screen.getByLabelText<HTMLInputElement>('Amount')
    amount.focus()
    fireEvent.change(amount, { target: { value: '99.5' } })
    server.db.expenses = [{ ...server.db.expenses[0], amount_cents: 7000 } as never]
    awayFor(60)
    await settle()
    expect(server.taken()).toContain('GET /api/cars/1/expenses')
    expect(screen.getByLabelText('Amount')).toBe(amount)
    expect(amount.value).toBe('99.5')
    expect(document.activeElement).toBe(amount)
  })

  it('keeps it when loading again fails, too', async () => {
    const server = await open('/cars/1')
    fireEvent.click(screen.getByRole('button', { name: 'Add expense' }))
    const amount = screen.getByLabelText<HTMLInputElement>('Amount')
    amount.focus()
    fireEvent.change(amount, { target: { value: '99.5' } })
    server.answerWith(offline)
    awayFor(60)
    await settle()
    expect(amount.isConnected).toBe(true)
    expect(amount.value).toBe('99.5')
    expect(document.activeElement).toBe(amount)
  })

  it('keeps the chosen year of the overhead', async () => {
    const server = await open('/business/overhead')
    fireEvent.click(screen.getByRole('button', { name: /2025/ }))
    await settle()
    server.taken()
    awayFor(60)
    await settle()
    expect(server.taken().sort()).toEqual(['GET /api/overhead', 'GET /api/overhead/year?year=2025'])
    expect(screen.getByRole('heading', { name: 'Paid in 2025' })).toBeDefined()
  })

  it('keeps the search and the stage of the cars', async () => {
    const server = await open('/cars?q=camry&stage=listed')
    awayFor(60)
    await settle()
    expect(server.taken()).toEqual(['GET /api/inventory?q=camry'])
    expect(window.location.search).toBe('?q=camry&stage=listed')
    expect(screen.getByRole('searchbox')).toHaveProperty('value', 'camry')
  })

  it('keeps the snoozed alerts open', async () => {
    const snoozed = [{ ...title, until: '2027-01-20' }]
    await open('/', { alerts: { alerts: [auction], snoozed } })
    const toggle = screen.getByRole('button', { name: 'Snoozed: 1' })
    fireEvent.click(toggle)
    awayFor(60)
    await settle()
    expect(toggle.isConnected).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps a typed date in the snooze sheet', async () => {
    await open('/', { alerts: { alerts: [auction, title], snoozed: [] } })
    fireEvent.click(screen.getByRole('button', { name: /^Snooze Auction/ }))
    const sheet = screen.getByRole('dialog', { name: 'Snooze' })
    const date = sheet.querySelector<HTMLInputElement>('input[type=date]')
    expect(date).not.toBeNull()
    if (date) fireEvent.change(date, { target: { value: '2027-02-14' } })
    awayFor(60)
    await settle()
    expect(date?.isConnected).toBe(true)
    expect(date?.value).toBe('2027-02-14')
  })

  it('does not bring back a row that was just snoozed', async () => {
    const server = await open('/', { alerts: { alerts: [auction, title], snoozed: [] } })
    fireEvent.click(screen.getByRole('button', { name: /^Snooze Auction/ }))
    // The lists from here on are slow, and the app comes back while they load.
    server.hold({ reads: true })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Tomorrow/ }))
    await settle()
    expect(screen.queryByRole('button', { name: /^Snooze Auction/ })).toBeNull()
    awayFor(60)
    await settle()
    expect(screen.queryByRole('button', { name: /^Snooze Auction/ })).toBeNull()
    await server.release()
    expect(screen.queryByRole('button', { name: /^Snooze Auction/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Snoozed: 1' })).toBeDefined()
  })

  it('gives the focus a place nearby when its control is not there any more', async () => {
    const server = await open('/', { alerts: { alerts: [auction, title], snoozed: [] } })
    screen.getByRole('button', { name: /^Snooze Auction/ }).focus()
    server.db.alerts = { alerts: [title], snoozed: [] }
    awayFor(60)
    await settle()
    expect(document.activeElement?.textContent).toBe('To do 1')

    screen.getByRole('button', { name: /^Snooze/ }).focus()
    server.db.alerts = { alerts: [], snoozed: [] }
    awayFor(60)
    await settle()
    // The last one went, and the part is still there.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'To do' }))
  })

  it('scrolls along when what is above the window gets taller, except at the very top', async () => {
    const server = await open('/')
    // jsdom does not lay out the page. Here the alerts are 150px, above everything else.
    const place = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    vi.stubGlobal('scrollY', 0)
    place.mockImplementation(function (this: Element) {
      const taller = document.querySelector('.home-alert') === null ? 0 : 150
      return new DOMRect(0, 300 + taller - window.scrollY, 100, 20)
    })
    server.db.alerts = { alerts: [overdue], snoozed: [] }
    awayFor(60)
    await settle()
    expect(scrollTo).not.toHaveBeenCalled()

    vi.stubGlobal('scrollY', 200)
    server.db.alerts = { alerts: [], snoozed: [] }
    awayFor(60)
    await settle()
    expect(scrollTo).toHaveBeenCalledWith({ top: 50, behavior: 'instant' })
    place.mockRestore()
  })

  it('leaves the focus where it is when its control stays', async () => {
    const server = await open('/', { alerts: { alerts: [auction, title], snoozed: [] } })
    const button = screen.getByRole('button', { name: /^Snooze Auction/ })
    button.focus()
    server.db.alerts = { alerts: [auction], snoozed: [] }
    awayFor(60)
    await settle()
    expect(document.activeElement).toBe(button)
  })

  it('gives the focus back after a sheet, also when everything loads again meanwhile', async () => {
    const server = await open('/business/overhead')
    const row = screen.getByRole('button', { name: /Floor jack/ })
    row.focus()
    fireEvent.click(row)
    // Loading starts while the sheet is open, and the cost is gone when it ends.
    server.db.overhead = []
    server.hold({ reads: true })
    awayFor(60)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    await server.release()
    expect(row.isConnected).toBe(false)
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }))
  })
})

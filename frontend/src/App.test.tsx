import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { save } from './api/data.ts'
import App from './App.tsx'
import { jsonResponse, stubApi } from './testing.ts'

const EMAIL = 'owner@example.com'
const PASSWORD = 'correct horse battery'

const loggedIn = () => jsonResponse(200, { email: EMAIL })
const unauthorized = () => jsonResponse(401, { detail: 'Not logged in' })
const healthy = () => jsonResponse(200, { status: 'ok', database: 'ok' })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

async function openMore() {
  fireEvent.click(await screen.findByRole('link', { name: 'More' }))
  await screen.findByRole('heading', { level: 1, name: 'More' })
}

async function submitLogin() {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: EMAIL } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: PASSWORD } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
}

describe('starting the app', () => {
  it('shows the login page when not logged in, set up for password managers', async () => {
    stubApi({ 'GET /api/auth/me': unauthorized })

    render(<App />)

    expect((await screen.findByLabelText('Email')).getAttribute('autocomplete')).toBe('username')
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('current-password')
  })

  it('goes straight to the home page when already logged in', async () => {
    stubApi({ 'GET /api/auth/me': loggedIn, 'GET /api/health': healthy })

    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
    expect(screen.queryByLabelText('Password')).toBeNull()
  })

  it('shows an error when the API is down, and recovers on retry', async () => {
    const replies = { 'GET /api/auth/me': () => new Response('Bad gateway', { status: 502 }) }
    stubApi(replies)

    render(<App />)
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 502')

    replies['GET /api/auth/me'] = unauthorized
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByLabelText('Email')).toBeDefined()
  })
})

describe('login', () => {
  it('sends the credentials, shows progress, then opens the home page', async () => {
    let finish: (response: Response) => void = () => undefined
    const fetchMock = stubApi({
      'GET /api/auth/me': unauthorized,
      'GET /api/health': healthy,
      'POST /api/auth/login': () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    })

    render(<App />)
    await submitLogin()

    const button = await screen.findByRole('button', { name: 'Logging in…' })
    // Never disabled, so it keeps the focus. A second press sends nothing.
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button).toHaveProperty('disabled', false)
    fireEvent.click(button)
    const logins = fetchMock.mock.calls.filter(([path]) => path === '/api/auth/login')
    expect(logins).toHaveLength(1)
    const init = logins[0]?.[1]
    expect(init?.body).toBe(JSON.stringify({ email: EMAIL, password: PASSWORD }))

    finish(loggedIn())

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
    await openMore()
    expect(screen.getByText(EMAIL)).toBeDefined()
  })

  it.each([
    [401, {}, 'Wrong email or password.'],
    [403, {}, 'not allowed from this address'],
    [422, {}, 'valid email address'],
    [429, { 'Retry-After': '95' }, 'Try again in 2 minutes.'],
    [429, { 'Retry-After': '30' }, 'Try again in 1 minute.'],
    [500, {}, 'HTTP 500'],
  ])('explains a %i response and lets me try again', async (status, headers, message) => {
    stubApi({
      'GET /api/auth/me': unauthorized,
      'POST /api/auth/login': () => jsonResponse(status, {}, headers),
    })

    render(<App />)
    await submitLogin()

    expect((await screen.findByRole('alert')).textContent).toContain(message)
    expect(screen.getByLabelText('Email')).toHaveProperty('value', EMAIL)
    expect(screen.getByRole('button', { name: 'Log in' })).toHaveProperty('disabled', false)
  })
})

describe('the login page', () => {
  it('keeps what password managers rely on in both fields', async () => {
    stubApi({ 'GET /api/auth/me': unauthorized })

    render(<App />)

    const email = await screen.findByLabelText('Email')
    const password = screen.getByLabelText('Password')
    const attributes = (field: HTMLElement) =>
      ['id', 'name', 'type', 'autocomplete'].map((name) => field.getAttribute(name))
    expect(attributes(email)).toEqual(['email', 'email', 'email', 'username'])
    expect(attributes(password)).toEqual(['password', 'password', 'password', 'current-password'])
    expect(email).toHaveProperty('required', true)
    expect(password).toHaveProperty('required', true)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Car Flip Tracker')
    // One real form, with the button that submits it, so Enter in a field logs in.
    expect(document.querySelectorAll('form')).toHaveLength(1)
    const form = email.closest('form')
    expect(password.closest('form')).toBe(form)
    expect(screen.getByRole('button', { name: 'Log in' }).getAttribute('type')).toBe('submit')
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('reads fields a password manager filled without events, and sends once', async () => {
    let finish: (response: Response) => void = () => undefined
    const fetchMock = stubApi({
      'GET /api/auth/me': unauthorized,
      'POST /api/auth/login': () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    })

    render(<App />)
    const email = await screen.findByLabelText<HTMLInputElement>('Email')
    email.value = EMAIL
    screen.getByLabelText<HTMLInputElement>('Password').value = PASSWORD
    const form = email.closest('form')
    if (!form) throw new Error('The fields are not in a form')
    // As pressing Enter in a field does.
    fireEvent.submit(form)
    fireEvent.submit(form)

    const button = await screen.findByRole('button', { name: 'Logging in…' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    const logins = fetchMock.mock.calls.filter(([path]) => path === '/api/auth/login')
    expect(logins).toHaveLength(1)
    expect(logins[0]?.[1]?.body).toBe(JSON.stringify({ email: EMAIL, password: PASSWORD }))
    finish(loggedIn())
    await screen.findByRole('heading', { level: 1, name: 'Home' })
  })

  it.each([
    [401, {}, 'Wrong email or password.'],
    [
      403,
      {},
      'Logging in is not allowed from this address. Open the app at its APP_ORIGIN address.',
    ],
    [422, {}, 'Enter a valid email address and password.'],
    [429, { 'Retry-After': '900' }, 'Too many failed attempts. Try again in 15 minutes.'],
    [429, {}, 'Too many failed attempts. Try again in 15 minutes.'],
  ])(
    'says a %i response word for word, and keeps what was typed',
    async (status, headers, message) => {
      stubApi({
        'GET /api/auth/me': unauthorized,
        'POST /api/auth/login': () => jsonResponse(status, {}, headers),
      })

      render(<App />)
      await submitLogin()

      expect((await screen.findByRole('alert')).textContent).toBe(message)
      expect(screen.getByLabelText('Email')).toHaveProperty('value', EMAIL)
      expect(screen.getByLabelText('Password')).toHaveProperty('value', PASSWORD)
    },
  )

  it('says it is loading while checking the session', async () => {
    stubApi({ 'GET /api/auth/me': () => new Promise<Response>(() => undefined) })

    render(<App />)

    expect((await screen.findByRole('status')).textContent).toBe('Loading…')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Car Flip Tracker')
    expect(screen.queryByLabelText('Email')).toBeNull()
  })

  it('shows nothing about money once logged out while Home shows it', async () => {
    const replies: Record<string, () => Response> = {
      'GET /api/auth/me': loggedIn,
      'GET /api/summary': () =>
        jsonResponse(200, {
          year: 2026,
          money_tied_up_cents: 2_794_750,
          profit_cents: 218_500,
          cars_sold: 2,
          average_profit_cents: 109_250,
          average_days_held: 64,
          in_progress: [],
          recently_sold: [],
          has_cars: true,
        }),
      'GET /api/alerts': () => jsonResponse(200, { alerts: [], snoozed: [] }),
      'GET /api/loans': () =>
        jsonResponse(200, {
          loans: [],
          owed_cents: 0,
          due_this_month_cents: 0,
          interest_paid_this_year_cents: 0,
        }),
    }
    stubApi(replies)

    render(<App />)
    expect(await screen.findByText('$27,947.50')).toBeDefined()
    // The session ends elsewhere, and the next load of Home finds out.
    replies['GET /api/summary'] = unauthorized
    replies['GET /api/alerts'] = unauthorized
    replies['GET /api/loans'] = unauthorized
    await act(() => save(() => Promise.resolve()))

    expect(await screen.findByLabelText('Email')).toBeDefined()
    expect(document.body.textContent).not.toContain('$')
    expect(screen.queryByText(/^Your cash in/)).toBeNull()
  })
})

describe('when logged in', () => {
  it('logs out from the More screen and returns to the login page', async () => {
    const fetchMock = stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/health': healthy,
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })

    render(<App />)
    await openMore()
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(await screen.findByLabelText('Email')).toBeDefined()
    expect(screen.queryByText(EMAIL)).toBeNull()
    expect(fetchMock.mock.calls.map(([path]) => path)).toContain('/api/auth/logout')
    // The next login starts at Home.
    expect(window.location.pathname).toBe('/')
  })

  it('says so when logging out fails', async () => {
    stubApi({
      'GET /api/auth/me': loggedIn,
      'GET /api/health': healthy,
      // The More screen loads these too, and its error would be a second alert.
      'GET /api/bid-defaults': () =>
        jsonResponse(200, {
          auction_fee_basis_points: 0,
          auction_fee_fixed_cents: 0,
          target_profit_cents: 0,
          target_profit_basis_points: null,
        }),
      'POST /api/auth/logout': () => Promise.reject(new TypeError('Failed to fetch')),
    })

    render(<App />)
    await openMore()
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect((await screen.findByRole('alert')).textContent).toContain('You are still logged in.')
    expect(screen.getByText(EMAIL)).toBeDefined()
  })

  it('returns to the login page when any request gets a 401', async () => {
    const replies = { 'GET /api/auth/me': loggedIn, 'GET /api/health': healthy }
    stubApi(replies)

    render(<App />)
    await openMore()
    await screen.findByText('All systems healthy')

    replies['GET /api/health'] = unauthorized
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))

    expect(await screen.findByLabelText('Email')).toBeDefined()
    expect(screen.queryByText(EMAIL)).toBeNull()
  })
})

describe('navigation', () => {
  const replies = { 'GET /api/auth/me': loggedIn, 'GET /api/health': healthy }

  it('changes the URL with the tabs, and the back button returns', async () => {
    stubApi(replies)

    render(<App />)
    await openMore()

    expect(window.location.pathname).toBe('/more')
    expect(screen.getByRole('link', { name: 'More' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBeNull()
    expect(document.title).toBe('More · Car Flip Tracker')

    act(() => {
      window.history.back()
    })

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
    expect(window.location.pathname).toBe('/')
  })

  it('opens the screen in the URL, as after a refresh', async () => {
    window.history.replaceState(null, '', '/more')
    stubApi(replies)

    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'More' })).toBeDefined()
    expect(screen.getByText(EMAIL)).toBeDefined()
  })

  it('keeps the URL through logging in', async () => {
    window.history.replaceState(null, '', '/more')
    stubApi({ ...replies, 'GET /api/auth/me': unauthorized, 'POST /api/auth/login': loggedIn })

    render(<App />)
    await submitLogin()

    expect(await screen.findByRole('heading', { level: 1, name: 'More' })).toBeDefined()
    expect(window.location.pathname).toBe('/more')
  })

  it('shows Home after logging in at /login, replacing the address', async () => {
    window.history.replaceState(null, '', '/login')
    const entries = window.history.length
    stubApi({ ...replies, 'GET /api/auth/me': unauthorized, 'POST /api/auth/login': loggedIn })

    render(<App />)
    await submitLogin()

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
    expect(window.location.pathname).toBe('/')
    // Replaced, not added, so Back does not return to /login.
    expect(window.history.length).toBe(entries)
  })

  it('shows Home when opening /login while logged in, replacing the address', async () => {
    window.history.replaceState(null, '', '/login')
    const entries = window.history.length
    stubApi(replies)

    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
    expect(window.location.pathname).toBe('/')
    expect(window.history.length).toBe(entries)
  })

  it('says when there is nothing at an address', async () => {
    window.history.replaceState(null, '', '/no-such-page')
    stubApi(replies)

    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined()
    fireEvent.click(screen.getByRole('link', { name: 'Go to Home' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeDefined()
  })
})

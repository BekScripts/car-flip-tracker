import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    expect(button).toHaveProperty('disabled', true)
    const init = fetchMock.mock.calls.find(([path]) => path === '/api/auth/login')?.[1]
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

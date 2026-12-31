import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoadedState } from '../components/States.tsx'
import { jsonResponse, stubApi } from '../testing.ts'
import { ApiError, describeError, getJson, sendJson } from './client.ts'
import { save, useLoad } from './data.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

interface Car {
  name: string
}

const fetchCar = async (id: string, signal: AbortSignal) =>
  (await getJson(`/api/cars/${id}`, signal)) as Car

function CarName({ id }: { id: string }) {
  const car = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
  return <LoadedState result={car}>{(data) => <p>{data.name}</p>}</LoadedState>
}

describe('useLoad and save', () => {
  it('loads, then loads again after a save', async () => {
    let name = 'Camry'
    const fetchMock = stubApi({
      'GET /api/cars/1': () => jsonResponse(200, { name }),
      'PATCH /api/cars/1': () => {
        name = 'Corolla'
        return jsonResponse(200, { name })
      },
    })

    render(<CarName id="1" />)
    expect(screen.getByRole('status').textContent).toContain('Loading')
    expect(await screen.findByText('Camry')).toBeDefined()

    const saved = await act(() => save(() => sendJson('PATCH', '/api/cars/1', { name: 'Corolla' })))

    expect(saved).toEqual({ name: 'Corolla' })
    expect(await screen.findByText('Corolla')).toBeDefined()
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[1]
    expect(patch?.body).toBe(JSON.stringify({ name: 'Corolla' }))
    expect(new Headers(patch?.headers).get('Content-Type')).toBe('application/json')
  })

  it('loads again when the key changes', async () => {
    stubApi({
      'GET /api/cars/1': () => jsonResponse(200, { name: 'Camry' }),
      'GET /api/cars/2': () => jsonResponse(200, { name: 'Civic' }),
    })

    const { rerender } = render(<CarName id="1" />)
    expect(await screen.findByText('Camry')).toBeDefined()

    rerender(<CarName id="2" />)
    expect(await screen.findByText('Civic')).toBeDefined()
    expect(screen.queryByText('Camry')).toBeNull()
  })

  it('keeps the old data when loading again fails, and can retry', async () => {
    const replies = { 'GET /api/cars/1': () => jsonResponse(200, { name: 'Camry' }) }
    stubApi(replies)

    render(<CarName id="1" />)
    await screen.findByText('Camry')

    replies['GET /api/cars/1'] = () => jsonResponse(500, {})
    await act(() => save(() => Promise.resolve()))

    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 500')
    expect(screen.getByText('Camry')).toBeDefined()

    replies['GET /api/cars/1'] = () => jsonResponse(200, { name: 'Camry 2' })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Camry 2')).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('loads again when a save got no answer, since it may have worked', async () => {
    const fetchMock = stubApi({ 'GET /api/cars/1': () => jsonResponse(200, { name: 'Camry' }) })

    render(<CarName id="1" />)
    await screen.findByText('Camry')

    await act(async () => {
      await expect(save(() => Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow()
    })

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })
  })
})

/** A part of a screen that loads, with its heading, as on the car page. */
function CarSection() {
  const car = useLoad('car 1', (signal) => fetchCar('1', signal))
  return (
    <main>
      <h1>Cars</h1>
      <section aria-labelledby="car-title">
        <h2 id="car-title">Car</h2>
        <LoadedState result={car}>{(data) => <p>{data.name}</p>}</LoadedState>
      </section>
    </main>
  )
}

describe('Try again', () => {
  it('gives the focus to the new Try again when it fails again', async () => {
    stubApi({ 'GET /api/cars/1': () => jsonResponse(500, {}) })
    render(<CarSection />)
    const first = await screen.findByRole('button', { name: 'Try again' })
    first.focus()

    fireEvent.click(first)
    expect(screen.getByRole('status').textContent).toContain('Loading')

    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(again).not.toBe(first)
    expect(document.activeElement).toBe(again)
  })

  it('gives the focus to the part that loaded', async () => {
    const replies = { 'GET /api/cars/1': () => jsonResponse(500, {}) }
    stubApi(replies)
    render(<CarSection />)
    const retry = await screen.findByRole('button', { name: 'Try again' })
    retry.focus()

    replies['GET /api/cars/1'] = () => jsonResponse(200, { name: 'Camry' })
    fireEvent.click(retry)

    expect(await screen.findByText('Camry')).toBeDefined()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Car' }))
  })
})

describe('describeError', () => {
  // Without "try again": a save that timed out may have worked, so saving again could record it twice.
  it.each([
    [
      'no connection',
      new TypeError('Failed to fetch'),
      'Could not reach the server. Check the connection.',
    ],
    [
      'too slow',
      new DOMException('signal timed out', 'TimeoutError'),
      'The server did not respond in time.',
    ],
    [
      'an unexpected answer',
      new ApiError(jsonResponse(503, {})),
      'The server had a problem (HTTP 503).',
    ],
  ])('says %s in plain words', (_, error, message) => {
    expect(describeError(error)).toBe(message)
    expect(message).not.toMatch(/API|try again/i)
  })

  it('gives the real HTTP status of a failed save', async () => {
    stubApi({ 'POST /api/cars': () => jsonResponse(500, { detail: 'Traceback …' }) })

    const saving = sendJson('POST', '/api/cars', { make: 'Ford' })

    await expect(saving).rejects.toThrow('The server had a problem (HTTP 500).')
  })
})

describe('ApiError', () => {
  it('reads the detail of a refused request', () => {
    const error = new ApiError(jsonResponse(409, {}), { detail: 'This car is already sold' })

    expect(error.message).toBe('This car is already sold')
    expect(error.fieldErrors).toEqual({})
  })

  it('does not show the detail of a server error', () => {
    const error = new ApiError(jsonResponse(500, {}), { detail: 'Traceback …' })

    expect(error.message).toBe('The server had a problem (HTTP 500).')
  })

  it('reads validation errors by field, keeping the first of each', () => {
    const error = new ApiError(jsonResponse(422, {}), {
      detail: [
        { loc: ['body', 'price_cents'], msg: 'Input should be greater than 0' },
        { loc: ['body', 'price_cents'], msg: 'Second problem' },
        { loc: ['body', 'loan', 'apr_bps'], msg: 'Value error, Too high' },
        { loc: ['body'], msg: 'Sale date is before purchase date' },
        'not an error',
      ],
    })

    expect(error.fieldErrors).toEqual({
      price_cents: 'Input should be greater than 0',
      'loan.apr_bps': 'Too high',
      '': 'Sale date is before purchase date',
    })
  })
})

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InventoryCar } from './api/inventory.ts'
import App from './App.tsx'
import { jsonResponse, makeCar, makeInventoryCar, stubApi } from './testing.ts'

// jsdom does not lay out the page. This is just enough of a browser for scrolling: a window of
// 800px on a page that is as tall as its parts and rows, drawn by calling frame().
const WINDOW = 800
const EMPTY_SCREEN = 500
const PART = 400
const ROW = 100

const watching = new Map<ResizeObserver, () => void>()
let drawn: number | null = null
let reported = 0

const height = () =>
  EMPTY_SCREEN +
  PART * document.querySelectorAll('main section').length +
  ROW * document.querySelectorAll('main li, main tbody tr').length

function setScroll(y: number) {
  const end = Math.max(0, height() - WINDOW)
  vi.stubGlobal('scrollY', Math.min(Math.max(0, y), end))
}

/** What a browser does before it draws: say what scrolled, then what has another size. */
function frame() {
  setScroll(window.scrollY)
  if (window.scrollY !== reported) {
    reported = window.scrollY
    window.dispatchEvent(new Event('scroll'))
  }
  if (height() !== drawn) {
    drawn = height()
    for (const report of [...watching.values()]) report()
  }
}

/** Lets answers arrive and screens render, and draws each time. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
    frame()
  }
}

/** As with a finger or the scrollbar, but without the events of the finger. */
function scrollBy(distance: number) {
  const to = window.scrollY + distance
  setScroll(to)
  // Otherwise the page is too short, and the test would show nothing.
  expect(window.scrollY).toBe(to)
  frame()
}

const cars = (count: number): InventoryCar[] =>
  Array.from({ length: count }, (_, i) =>
    makeInventoryCar({ id: i + 1, model: `Camry ${String(i + 1)}` }),
  )

type Replies = Parameters<typeof stubApi>[0]
let replies: Replies
let fetchMock: ReturnType<typeof stubApi>

beforeEach(() => {
  drawn = null
  reported = 0
  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('scrollTo', (_x: number, y: number) => {
    setScroll(y)
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        this.callback = callback
      }
      callback: () => void
      observe() {
        watching.set(this as unknown as ResizeObserver, this.callback)
        // The first report comes with the next frame, also when nothing changes.
        drawn = null
      }
      disconnect() {
        watching.delete(this as unknown as ResizeObserver)
      }
    },
  )
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(height)
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(WINDOW)
  replies = {
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/inventory': () => jsonResponse(200, cars(30)),
    'GET /api/cars/1': () => jsonResponse(200, makeCar()),
  }
  fetchMock = stubApi(replies)
})

afterEach(() => {
  cleanup()
  expect(watching.size).toBe(0)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

async function open(address: string) {
  window.history.replaceState(null, '', address)
  render(<App />)
  await settle()
}

async function travel(where: 'back' | 'forward') {
  const arrived = new Promise((resolve) => {
    window.addEventListener('popstate', resolve, { once: true })
  })
  await act(async () => {
    window.history[where]()
    await arrived
  })
  frame()
}

const goBack = () => travel('back')
const goForward = () => travel('forward')

async function press(name: string | RegExp) {
  // The tabs come first, before a link back on the screen with the same name.
  const [link] = screen.getAllByRole('link', { name })
  if (!link) throw new Error('No such link')
  fireEvent.click(link)
  frame()
  await settle()
}

/** Opens Cars, scrolls to 1500 and opens a car, at its top. */
async function openCarFromList(address = '/cars') {
  await open(address)
  scrollBy(1500)
  await press(/Camry 1$/)
  expect(window.location.pathname).toBe('/cars/1')
  expect(window.scrollY).toBe(0)
}

/** Answers when told to. */
function answerLater(request: string, answer: () => Response) {
  let send: () => void = () => undefined
  replies[request] = () =>
    new Promise((resolve) => {
      send = () => {
        resolve(answer())
      }
    })
  return async () => {
    send()
    await settle()
  }
}

describe('going back or forward to a screen', () => {
  it('returns to where it was left, for each entry of the history', async () => {
    await openCarFromList()
    scrollBy(300)

    await goBack()
    await settle()
    expect(window.scrollY).toBe(1500)
    scrollBy(-200)

    await goForward()
    await settle()
    expect(window.location.pathname).toBe('/cars/1')
    expect(window.scrollY).toBe(300)

    await goBack()
    await settle()
    expect(window.scrollY).toBe(1300)
  })

  it('keeps apart two entries with the same address', async () => {
    await openCarFromList()
    await press('Cars')
    expect(window.scrollY).toBe(0)
    scrollBy(700)
    await press('More')

    await goBack()
    await settle()
    expect(window.location.pathname).toBe('/cars')
    expect(window.scrollY).toBe(700)
    await goBack()
    await goBack()
    await settle()
    expect(window.location.pathname).toBe('/cars')
    expect(window.scrollY).toBe(1500)
  })

  it('waits for a slow answer, without asking twice', async () => {
    await openCarFromList()
    const answer = answerLater('GET /api/inventory', () => jsonResponse(200, cars(30)))
    const asked = () => fetchMock.mock.calls.filter(([path]) => path === '/api/inventory').length
    const before = asked()

    await goBack()
    await settle()
    expect(window.scrollY).toBe(0)
    await answer()

    expect(window.scrollY).toBe(1500)
    expect(asked()).toBe(before + 1)
    expect(window.location.search).toBe('')
  })

  it('remembers the place when leaving again before the answer', async () => {
    await openCarFromList()
    const late = answerLater('GET /api/inventory', () => jsonResponse(200, cars(30)))
    await goBack()
    await settle()
    await goForward()
    await late()
    expect(window.scrollY).toBe(0)

    replies['GET /api/inventory'] = () => jsonResponse(200, cars(30))
    await goBack()
    await settle()
    expect(window.scrollY).toBe(1500)
  })

  // In a browser, React draws the screen between two listeners, and Cars then replaces its address.
  // jsdom does not, so this only checks the order that makes it work.
  it('hears of it before the router does', async () => {
    const added = vi.spyOn(window, 'addEventListener')
    await open('/cars')
    const heard = added.mock.calls.filter(([type]) => type === 'popstate')
    expect(heard.length).toBeGreaterThan(1)
    expect(heard.map(([, listener]) => (listener as () => void).name)[0]).toBe('handlePop')
  })

  it('still knows the place after the page was loaded again', async () => {
    await openCarFromList()
    cleanup()
    render(<App />)
    await settle()

    await goBack()
    await settle()
    expect(window.scrollY).toBe(1500)
  })

  it('stays at the place while parts above it still load', async () => {
    await open('/cars/1')
    scrollBy(400)
    await press('More')
    const answer = answerLater('GET /api/cars/1/bid-estimates', () => jsonResponse(500, {}))
    await goBack()
    await settle()
    expect(window.scrollY).toBe(400)
    // A browser that keeps what is on the screen in place moves the page when it grows.
    document.querySelector('main')?.append(document.createElement('section'))
    setScroll(800)
    // Otherwise the page is too short, and the test would show nothing.
    expect(window.scrollY).toBe(800)
    frame()
    expect(window.scrollY).toBe(400)
    await answer()
  })
})

describe('giving up', () => {
  it('leaves a screen that could not load as it is', async () => {
    await openCarFromList()
    replies['GET /api/inventory'] = () => jsonResponse(500, {})
    await goBack()
    await settle()
    expect(screen.getByRole('alert')).toBeDefined()
    expect(window.scrollY).toBe(0)

    // Try again was pressed, so what loads now does not move the page.
    replies['GET /api/inventory'] = () => jsonResponse(200, cars(30))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await settle()
    expect(screen.getByRole('link', { name: /Camry 30$/ })).toBeDefined()
    expect(window.scrollY).toBe(0)
  })

  it('leaves a car that is gone as it is', async () => {
    await open('/cars/1')
    scrollBy(400)
    await press('More')
    replies['GET /api/cars/1'] = () => jsonResponse(404, { detail: 'Car not found' })
    await goBack()
    await settle()
    expect(screen.getByRole('alert')).toBeDefined()
    expect(window.scrollY).toBe(0)
  })

  it('leaves a screen that got shorter as it is', async () => {
    await openCarFromList()
    replies['GET /api/inventory'] = () => jsonResponse(200, cars(5))
    await goBack()
    await settle()
    expect(screen.getByRole('link', { name: /Camry 5$/ })).toBeDefined()
    expect(window.scrollY).toBe(0)
  })

  it.each([
    ['tapped', () => fireEvent.pointerDown(document.body)],
    ['typed', () => fireEvent.keyDown(document.body, { key: 'Tab' })],
    ['turned the wheel', () => fireEvent.wheel(document.body)],
    // As a screen reader does, without the events of a finger.
    ['pressed something', () => fireEvent.click(document.body)],
  ])('does not scroll once the person has %s', async (_, doIt) => {
    await openCarFromList()
    const answer = answerLater('GET /api/inventory', () => jsonResponse(200, cars(30)))
    await goBack()
    await settle()
    doIt()
    await answer()
    expect(screen.getByRole('link', { name: /Camry 30$/ })).toBeDefined()
    expect(window.scrollY).toBe(0)
  })

  it('does not scroll once the person has scrolled, also with the scrollbar', async () => {
    await openCarFromList()
    const answer = answerLater('GET /api/inventory', () => jsonResponse(200, cars(30)))
    await goBack()
    // Something short to scroll in while it loads.
    document.querySelector('main')?.append(document.createElement('section'))
    await settle()
    scrollBy(60)
    await answer()
    expect(window.scrollY).toBe(60)
  })

  it('does not scroll a phone that was turned on its side while loading', async () => {
    await openCarFromList()
    const answer = answerLater('GET /api/inventory', () => jsonResponse(200, cars(30)))
    await goBack()
    await settle()
    vi.stubGlobal('innerWidth', 390)
    await answer()
    expect(window.scrollY).toBe(0)
  })
})

describe('links and filters', () => {
  it('opens a screen with a link at its top, also one that was scrolled before', async () => {
    await openCarFromList()
    scrollBy(300)
    await press('Cars')
    expect(window.location.pathname).toBe('/cars')
    expect(window.scrollY).toBe(0)

    // More is tall from the start, so it does not get to its top by being short.
    scrollBy(500)
    fireEvent.click(screen.getByRole('link', { name: 'More' }))
    expect(height()).toBeGreaterThan(WINDOW + 500)
    frame()
    expect(window.scrollY).toBe(0)
  })

  it('does not move the page for another address of the same screen', async () => {
    await open('/cars?stage=bidding')
    scrollBy(1500)
    await press('Cars')
    expect(window.location.search).toBe('')
    expect(window.scrollY).toBe(1500)
    scrollBy(-400)

    await goBack()
    await settle()
    expect(window.location.search).toBe('?stage=bidding')
    expect(window.scrollY).toBe(1500)
  })

  it('does not move the page for a filter, and keeps the place with it', async () => {
    await open('/cars')
    scrollBy(1500)
    const entries = window.history.length
    fireEvent.click(screen.getByRole('button', { name: /Bidding/ }))
    await settle()
    expect(window.location.search).toBe('?stage=bidding')
    expect(window.scrollY).toBe(1500)
    expect(window.history.length).toBe(entries)

    await press(/Camry 1$/)
    await goBack()
    await settle()
    expect(window.location.search).toBe('?stage=bidding')
    expect(window.scrollY).toBe(1500)
  })
})

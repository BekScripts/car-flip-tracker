import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRouter } from 'wouter'
import App from './App.tsx'
import { entryOf, SCREENS, TABS } from './screens.ts'
import { jsonResponse, stubApi } from './testing.ts'
import { settle, startServer, stopServer } from './testing-server.ts'

/** A window this wide, in rem. `resize` makes it another width, as dragging its edge does. */
function windowOf(rem: number) {
  let width = rem
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      const least = /^\(min-width: ([\d.]+)rem\)$/.exec(query)?.[1]
      return least !== undefined && width >= Number(least)
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
  return {
    resize: (to: number) => {
      width = to
      act(() => {
        for (const listener of [...listeners]) listener()
      })
    },
  }
}

const PHONE = 24.375
const TABLET = 63.9
const DESK = 64

beforeEach(() => {
  startServer()
})

afterEach(async () => {
  await stopServer()
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

async function open(address: string) {
  window.history.replaceState(null, '', address)
  render(<App />)
  await settle()
}

const menu = () => screen.getByRole('navigation', { name: 'Main' })
const entries = () => within(menu()).getAllByRole('link')
/** Everything a screen reader calls the current page, also outside of the menu. */
const marked = () =>
  [...document.querySelectorAll('[aria-current="page"]')].map((entry) => entry.textContent)

describe('the menu around every screen', () => {
  it('has the five tabs below 1,024px, and Bid calculator too from there', async () => {
    const { resize } = windowOf(TABLET)
    await open('/')
    const tabs = ['Home', 'Cars', 'Loans', 'Business', 'More']
    expect(entries().map((entry) => entry.textContent)).toEqual(tabs)

    resize(DESK)
    expect(entries().map((entry) => entry.textContent)).toEqual([
      'Home',
      'Cars',
      'Loans',
      'Business',
      'Bid calculator',
      'More',
    ])
    // Each with its icon.
    expect(entries().filter((entry) => entry.querySelector('svg') === null)).toEqual([])
    expect(menu().compareDocumentPosition(screen.getByRole('main'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  const addresses: [address: string, phone: string | null, desk?: string][] = [
    ['/', 'Home'],
    ['/cars', 'Cars'],
    ['/cars/', 'Cars'],
    ['/CARS', 'Cars'],
    ['/cars?stage=listed', 'Cars'],
    ['/cars/new', 'Cars'],
    ['/cars/1', 'Cars'],
    // A car that is gone is still one of the cars.
    ['/cars/999', 'Cars'],
    ['/cars/1/edit', 'Cars'],
    ['/bid', 'Cars', 'Bid calculator'],
    ['/loans', 'Loans'],
    ['/loans/new?car=1', 'Loans'],
    ['/loans/5', 'Loans'],
    ['/loans/5/edit', 'Loans'],
    ['/business', 'Business'],
    ['/business/overhead', 'Business'],
    ['/business/reports', 'Business'],
    ['/business/car-count', 'Business'],
    ['/more', 'More'],
    ['/dev/components', 'More'],
    // It becomes Home once logged in.
    ['/login', 'Home'],
    ['/nothing', null],
    ['/cars/1/nothing', null],
    ['/business/nothing', null],
  ]

  it.each(addresses)('marks one entry at %s', async (address, phone, desk = phone ?? undefined) => {
    const { resize } = windowOf(PHONE)
    await open(address)
    expect(marked()).toEqual(phone === null ? [] : [phone])
    resize(DESK)
    expect(marked()).toEqual(desk === undefined ? [] : [desk])
    resize(PHONE)
    expect(marked()).toEqual(phone === null ? [] : [phone])
  })

  it('has an entry for every screen', () => {
    const { parser } = renderHook(() => useRouter()).result.current
    const paths = TABS.map(({ path }) => path)
    const tabs = TABS.filter(({ onlyInMenu }) => onlyInMenu === undefined).map(({ path }) => path)
    for (const screenPath of Object.keys(SCREENS)) {
      const address = screenPath.replace(':id', '1')
      expect(paths, address).toContain(entryOf(address, true, parser))
      expect(tabs, address).toContain(entryOf(address, false, parser))
    }
  })

  it('opens the bid calculator, and Back returns', async () => {
    windowOf(DESK)
    await open('/loans')
    const entry = within(menu()).getByRole('link', { name: 'Bid calculator' })
    entry.focus()
    fireEvent.click(entry)
    expect(await screen.findByRole('heading', { level: 1, name: 'Bid calculator' })).toBeDefined()
    expect(marked()).toEqual(['Bid calculator'])
    // As before, the focus stays where it was pressed.
    expect(document.activeElement).toBe(entry)

    act(() => {
      window.history.back()
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Loans' })).toBeDefined()
    expect(marked()).toEqual(['Loans'])
  })

  it('is known to be longer than its place only while it is', async () => {
    const watched = new Map<Element, () => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly changed: () => void
        constructor(changed: () => void) {
          this.changed = changed
        }
        observe(element: Element) {
          watched.set(element, this.changed)
        }
        disconnect() {
          watched.clear()
        }
      },
    )
    windowOf(DESK)
    await open('/')
    const bar = menu().parentElement
    if (bar === null) throw new Error('The menu has nothing around it')
    const sized = (content: number, place: number) => {
      vi.spyOn(bar, 'scrollHeight', 'get').mockReturnValue(content)
      vi.spyOn(bar, 'clientHeight', 'get').mockReturnValue(place)
    }
    const changed = (element: Element) => {
      act(() => watched.get(element)?.())
      return bar.classList.contains('tab-bar--longer')
    }
    sized(700, 700)
    expect(changed(bar)).toBe(false)
    // A lower window.
    sized(342, 220)
    expect(changed(bar)).toBe(true)
    // A higher one, where rounding makes a difference of 1.
    sized(701, 700)
    expect(changed(bar)).toBe(false)
    // The same window, and larger text.
    sized(760, 700)
    expect(changed(menu())).toBe(true)
  })

  it('is not there when logged out', async () => {
    await stopServer()
    stubApi({ 'GET /api/auth/me': () => jsonResponse(401, { detail: 'Not logged in' }) })
    windowOf(DESK)
    render(<App />)
    expect(await screen.findByLabelText('Email')).toBeDefined()
    expect(screen.queryByRole('navigation')).toBeNull()
  })
})

describe('a window that becomes wider or narrower than 1,024px', () => {
  it('keeps what is typed in a form, and the focus', async () => {
    const { resize } = windowOf(TABLET)
    await open('/bid')
    const field = await screen.findByLabelText<HTMLInputElement>('Repairs')
    field.focus()
    fireEvent.change(field, { target: { value: '1,234.56' } })
    for (const width of [DESK, TABLET]) {
      resize(width)
      expect(screen.getByLabelText('Repairs')).toBe(field)
      expect(field.value).toBe('1,234.56')
      expect(document.activeElement).toBe(field)
    }
  })

  it('keeps a sheet open, with what is typed in it', async () => {
    const { resize } = windowOf(DESK)
    await open('/business/overhead')
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    const sheet = screen.getByRole('dialog', { name: 'Add overhead' })
    const field = within(sheet).getByLabelText<HTMLInputElement>('Amount')
    fireEvent.change(field, { target: { value: '86.50' } })
    for (const width of [PHONE, DESK]) {
      resize(width)
      expect(screen.getByRole('dialog', { name: 'Add overhead' })).toBe(sheet)
      expect(within(sheet).getByLabelText('Amount')).toBe(field)
      expect(field.value).toBe('86.50')
    }
  })
})

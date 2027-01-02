import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { STAGES, type Stage } from '../domain/stages.ts'
import { shrink, type Shrunk } from '../files/shrink.ts'
import { addFiles, forgetAll } from '../files/uploads.ts'
import { formatDayOf } from '../format/date.ts'
import { jsonResponse, makeCar } from '../testing.ts'
import {
  awayFor,
  choose as chooseFrom,
  makeFile,
  makeRecords,
  returnToApp,
  setClock,
  settle,
  startServer,
  stopServer,
  type Records,
} from '../testing-server.ts'
import { receiptsOf } from './receiptPlace.ts'

// jsdom cannot open a picture. See files/shrink.test.ts.
vi.mock('../files/shrink.ts', () => ({ shrink: vi.fn() }))

const small: Shrunk = {
  jpeg: new Blob(['small'], { type: 'image/jpeg' }),
  picture: 'data:image/jpeg;base64,tiny',
}

beforeEach(() => {
  setClock('2026-12-30T10:00:00')
  vi.mocked(shrink).mockReset().mockResolvedValue(small)
})

afterEach(async () => {
  returnToApp()
  await stopServer()
  cleanup()
  forgetAll()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

type Server = ReturnType<typeof startServer>

/** The page of car 1, a 2018 Toyota Camry, with this many photos: IMG_1.jpg and so on. */
async function openCar(count = 0, changes: Partial<Records> = {}): Promise<Server> {
  const server = startServer({
    canAddFiles: true,
    photos: Array.from({ length: count }, (_, i) =>
      makeFile(i + 1, `IMG_${String(i + 1)}.jpg`),
    ),
    ...changes,
  })
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  await settle()
  server.taken()
  return server
}

const photo = (name: string) => new File(['original'], name, { type: 'image/jpeg' })
const named = (...names: string[]) => names.map((name) => photo(`${name}.jpg`))

const queryPart = () => screen.queryByRole('region', { name: 'Photos' })
const part = () => screen.getByRole('region', { name: 'Photos' })
const heading = () => within(part()).getByRole('heading', { name: 'Photos' })
const viewer = () => screen.getByRole('dialog', { name: /^Photo \d+ of \d+$/ })
const question = () => screen.getByRole('dialog', { name: 'Delete this photo?' })
const button = (name: string | RegExp, within_: HTMLElement = part()) =>
  within(within_).getByRole('button', { name })
const queryButton = (name: string | RegExp) =>
  queryPart() && within(part()).queryByRole('button', { name })
/** The ids of the saved photos. */
const tiles = () =>
  [...part().querySelectorAll('.photo-tile--opens')].map((tile) => Number(tile.id.split('-').at(-1)))
/** The small pictures that were asked for, by their address. */
const pictures = () =>
  [...part().querySelectorAll<HTMLImageElement>('.photo-tile__picture img')]
/** With the one at the top of the page, which takes its turn first. */
const everyPicture = () => [
  ...document.querySelectorAll<HTMLImageElement>('main .photo-tile__picture img'),
]
/** What stands on the ones that are not saved. */
const pending = () =>
  [...part().querySelectorAll('li.photo-tile')].map((tile) => tile.textContent)
const status = () => part().querySelector('.photos-status')?.textContent
const toasts = () => document.querySelector('.toast-area')?.textContent
/** What was read out of the viewer since it opened. */
const heardInViewer = () =>
  viewer().querySelector('.visually-hidden[role=status]')?.textContent
const inViewer = () => within(viewer()).getByRole('img').getAttribute('src')

async function press(name: string | RegExp, within_?: HTMLElement) {
  const target = button(name, within_)
  target.focus()
  fireEvent.click(target)
  await settle()
}

async function choose(...files: File[]) {
  const input = part().querySelector('input[type=file]')
  if (input === null) throw new Error('No picker')
  fireEvent.change(input, { target: { files } })
  await settle()
}

const key = (name: string, more: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...more })

async function deleteShown() {
  await press('Delete photo', viewer())
  await press('Delete photo', question())
}

const puts = (server: Server) => server.sent.filter(({ request }) => request.startsWith('PUT'))
const lists = (requests: string[]) =>
  requests.filter((request) => request === 'GET /api/cars/1/photos').length
/** Answers the uploads like this, and everything else as always. */
function answerUploads(server: Server, reply: (name: string) => Response | Error | undefined) {
  server.answerWith((request) =>
    request.startsWith('PUT') ? reply(String(server.sent.at(-1)?.body.name)) : undefined,
  )
}
const offline = () => new TypeError('Failed to fetch')

describe('the photos of a car', () => {
  it.each(Object.keys(STAGES) as Stage[])('are there and can be added in %s', async (stage) => {
    const server = await openCar(1, { car: makeCar({ ...makeRecords().car, stage, location: 'Lot B' }) })
    const right = [...document.querySelectorAll('.car__column:last-child > section h2')]
    const names = right.map((title) => title.textContent)
    const before = ['bidding', 'lost'].includes(stage) ? undefined : 'Paperwork'
    expect(names[names.indexOf('Photos') - 1]).toBe(before)
    expect(names.slice(names.indexOf('Photos') + 1)).toEqual(['Details'])

    await choose(...named('a'))
    expect(tiles()).toEqual([1, 100])
    // The paperwork item about photos is ticked off by hand.
    expect(puts(server)).toHaveLength(1)
    expect(puts(server)[0]?.request).toMatch(/^PUT \/api\/cars\/1\/photos\/[\w-]{36}$/)
  })

  it('says when there are none, with the button to add some', async () => {
    await openCar(0)
    expect(part().textContent).toContain('No photos yet')
    const input = part().querySelector('input')
    expect(button('Add photos')).toBeDefined()
    expect(input?.accept).toBe('image/*')
    expect(input?.multiple).toBe(true)
    expect(input?.hasAttribute('capture')).toBe(false)
  })

  it('has one, without a way to another', async () => {
    await openCar(1)
    await press('Photo 1 of 1, added Dec 30, 2026')
    expect(within(viewer()).queryByRole('button', { name: 'Next' })).toBeNull()
    expect(within(viewer()).queryByRole('button', { name: 'Previous' })).toBeNull()
    key('ArrowRight')
    expect(inViewer()).toBe('/api/files/1')
  })

  it('has all 60, each with its place and its day', async () => {
    await openCar(60)
    const opens = within(part()).getAllByRole('button', { name: /^Photo/ })
    expect(opens).toHaveLength(60)
    expect(opens[59]?.textContent).toBe('Photo 60 of 60, added Dec 30, 2026')
    // Nothing of them counts as loading, or going Back would wait for it forever.
    expect(part().querySelector('[data-loading]')).toBeNull()
  })

  it('asks for at most six pictures at a time, until all are there', async () => {
    await openCar(60)
    expect(everyPicture()).toHaveLength(6)
    const [first, second] = everyPicture()
    if (!first || !second) throw new Error('No pictures')
    fireEvent.load(first)
    fireEvent.error(second)
    // One is there and one failed, so two more get their turn.
    expect(everyPicture()).toHaveLength(7)
    const loaded = new Set([first])
    for (let next; (next = everyPicture().find((each) => !loaded.has(each))); ) {
      loaded.add(next)
      fireEvent.load(next)
      expect(everyPicture().length - loaded.size).toBeLessThanOrEqual(6)
    }
    // The 60 of the part and the one at the top, without the one that failed.
    expect(loaded.size).toBe(60)
  })

  it('gives the turns of a page that was left to the next one', async () => {
    await openCar(60)
    fireEvent.click(screen.getByRole('link', { name: 'More' }))
    await settle()
    act(() => {
      window.history.back()
    })
    await settle()
    await settle()
    expect(everyPicture()).toHaveLength(6)
  })

  it('does not ask for a picture out of the window, also when it was there for a moment', async () => {
    const told: ((visible: boolean) => void)[] = []
    const every = globalThis.IntersectionObserver
    vi.stubGlobal(
      'IntersectionObserver',
      class extends every {
        constructor(tell: IntersectionObserverCallback) {
          super(tell)
          told.push((visible) => {
            act(() => {
              tell([{ isIntersecting: visible } as IntersectionObserverEntry], this)
            })
          })
        }
        override observe() {
          return undefined
        }
      },
    )
    await openCar(8)
    expect(pictures()).toHaveLength(0)
    // The one at the top, and the first six of the part.
    for (const tell of told.slice(0, 7)) tell(true)
    expect(everyPicture()).toHaveLength(6)
    // The seventh waits for its turn, and is scrolled out of the window meanwhile.
    told[6]?.(false)
    told[7]?.(true)
    const [first] = everyPicture()
    if (first) fireEvent.load(first)
    expect(pictures().map((each) => each.getAttribute('src'))).toContain('/api/files/7/small')
    expect(everyPicture()).toHaveLength(7)
  })

  it('has the day on this device, not in UTC', () => {
    const late = new Date(2026, 11, 31, 23, 30)
    expect(formatDayOf(late.toISOString())).toBe('Dec 31, 2026')
    expect(formatDayOf(new Date(2027, 0, 1, 0, 30).toISOString())).toBe('Jan 1, 2027')
  })

  it('are asked for once after 5 minutes, and what is open stays', async () => {
    const server = await openCar(3)
    await press(/^Photo 2 of 3/)
    await press('Next', viewer())
    awayFor(5)
    await settle()
    expect(lists(server.taken())).toBe(1)
    expect(inViewer()).toBe('/api/files/3')
    expect(document.activeElement).toBe(button('Next', viewer()))
  })
})

describe('adding photos', () => {
  it('works from Add at the top in the same way, and goes to where they show', async () => {
    const server = await openCar(1)
    const top = document.querySelector('header.page-band')
    const input = top?.querySelector<HTMLInputElement>('input[type=file]')
    if (!input) throw new Error('No picker at the top')
    const clicked = vi.spyOn(input, 'click')
    const add = await chooseFrom('Add', 'Photo')
    expect(clicked).toHaveBeenCalledTimes(1)
    // Nothing chosen: the focus stays.
    expect(document.activeElement).toBe(add)
    expect([input.accept, input.multiple]).toEqual(['image/*', true])

    fireEvent.change(input, { target: { files: named('a') } })
    expect(document.activeElement).toBe(heading())
    await settle()
    expect(tiles()).toEqual([1, 100])
    expect(puts(server)).toHaveLength(1)
  })

  it('sends the small JPEG and never the original', async () => {
    await openCar()
    await choose(...named('a'))
    const sent = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(sent?.[1]?.body).toBe(small.jpeg)
  })

  it('sends several one at a time, with one that fails', async () => {
    const server = await openCar(2)
    server.hold({ uploads: true })
    answerUploads(server, (name) =>
      name === 'c.jpg' ? jsonResponse(422, { detail: 'This photo is damaged.' }) : undefined,
    )
    await choose(...named('a', 'b', 'c', 'd', 'e'))

    // Their room is there at once, so the grid does not grow with each answer.
    expect(pending()).toEqual([
      'a.jpg: Sending…',
      'b.jpg: Waiting',
      'c.jpg: Waiting',
      'd.jpg: Waiting',
      'e.jpg: Waiting',
    ])
    expect(status()).toBe('Sending 1 of 5…')
    expect(puts(server)).toHaveLength(1)
    await server.release()

    expect(tiles()).toEqual([1, 2, 100, 101, 102, 103])
    expect(pending()).toEqual(['c.jpg: Not added'])
    expect(part().textContent).toContain('Not added. This photo is damaged.')
    expect(status()).toBe('')
    expect(toasts()).toBe(
      '1 of 5 photos was not added to the 2018 Toyota Camry. See “Photos” on its page.Close',
    )
    expect(puts(server)).toHaveLength(5)
    expect(lists(server.taken())).toBe(1)
    // One alone has its own button only.
    expect(queryButton('Try all again')).toBeNull()

    server.answerWith(null)
    server.hold({ uploads: true })
    await press('Try again: c.jpg')
    // Its row stays, busy, and the button keeps the focus.
    expect(document.activeElement).toBe(button('Try again: c.jpg'))
    await server.release()
    expect(pending()).toEqual([])
    expect(tiles()).toHaveLength(7)
    expect(document.activeElement).toBe(button('Add photos'))
    expect(puts(server)).toHaveLength(1)
  })

  it('says so once in a toast when all are there', async () => {
    await openCar()
    await choose(...named('a', 'b'))
    expect(toasts()).toBe('Added 2 photos to the 2018 Toyota Camry')
    expect(status()).toBe('')
    expect(part().textContent).not.toContain('not added')
  })

  it('says once in a toast what failed, also where the part is out of the window', async () => {
    const said: string[] = []
    const server = await openCar()
    const area = document.querySelector('.toast-area')
    if (area === null) throw new Error('No toasts')
    const heard = new MutationObserver(() => {
      if (area.textContent !== '') said.push(area.textContent)
    })
    heard.observe(area, { childList: true, subtree: true })
    answerUploads(server, () => jsonResponse(503, {}))
    await choose(...named('a'))
    heard.disconnect()
    expect(said).toEqual([
      '1 photo was not added to the 2018 Toyota Camry. See “Photos” on its page.Close',
    ])
    // What is read out in the part itself says nothing of it.
    const live = [...part().querySelectorAll('[role=status], [role=alert]')]
    expect(live.map((each) => each.textContent)).toEqual([''])
  })

  it('shows the words of the API when the car is full, or for a PDF', async () => {
    const server = await openCar(1)
    const full = 'A car has at most 60 photos.'
    const wrong = 'This is not a JPEG, PNG, WebP or HEIC photo.'
    answerUploads(server, (name) =>
      name === 'a.jpg'
        ? jsonResponse(409, { detail: full })
        : jsonResponse(422, { detail: wrong }),
    )
    await choose(photo('a.jpg'), new File(['%PDF-'], 'b.pdf', { type: 'application/pdf' }))
    expect(part().textContent).toContain(`Not added. ${full}`)
    expect(part().textContent).toContain(`Not added. ${wrong}`)
    await press('Remove a.jpg')
    expect(pending()).toEqual(['b.pdf: Not added'])
    expect(document.activeElement).toBe(button('Add photos'))
  })

  it('goes on when the page is left, and what failed is there again on the page', async () => {
    const server = await openCar()
    server.hold({ uploads: true })
    answerUploads(server, (name) => (name === 'b.jpg' ? jsonResponse(503, {}) : undefined))
    await choose(...named('a', 'b'))
    fireEvent.click(screen.getByRole('link', { name: 'More' }))
    await server.release()
    expect(queryPart()).toBeNull()
    expect(toasts()).toContain('1 of 2 photos was not added to the 2018 Toyota Camry.')

    act(() => {
      window.history.back()
    })
    await settle()
    await settle()
    expect(tiles()).toEqual([100])
    expect(button('Try again: b.jpg')).toBeDefined()
  })

  it('says that the car is gone when it was deleted meanwhile', async () => {
    const server = await openCar()
    answerUploads(server, () => jsonResponse(404, { detail: 'Not found' }))
    await choose(...named('a', 'b'))
    expect(puts(server)).toHaveLength(1)
    expect(toasts()).toContain('The car was deleted. 2 photos were not added.')
  })

  it('tells each in its own words when a receipt waits with it, and loads again once', async () => {
    const server = await openCar()
    const [expense] = server.db.expenses
    if (!expense) throw new Error('No expense')
    const place = receiptsOf(expense, '$45.00 for parts')
    const said = new Set<string>()
    const area = document.querySelector('.toast-area')
    if (area === null) throw new Error('No toasts')
    const heard = new MutationObserver(() => {
      if (area.textContent !== '') said.add(area.textContent)
    })
    heard.observe(area, { childList: true, subtree: true })
    server.hold({ uploads: true })
    act(() => {
      addFiles(named('bill'), { list: 'x', place })
    })
    await choose(...named('a', 'b'))
    expect(status()).toBe('Sending 1 of 2…')
    expect(puts(server)).toHaveLength(1)
    await server.release()
    heard.disconnect()

    expect([...said]).toEqual([
      'Added 1 receipt to $45.00 for parts',
      'Added 2 photos to the 2018 Toyota Camry',
    ])
    expect(expense.files).toHaveLength(1)
    expect(server.db.photos).toHaveLength(2)
    expect(lists(server.taken())).toBe(1)
  })
})

describe('Try all again', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `p${String(i)}`)

  it('sends each of ten once more, one at a time, with its own key', async () => {
    const server = await openCar()
    answerUploads(server, offline)
    await choose(...named(...ten))
    expect(pending()).toHaveLength(10)
    expect(part().textContent).toContain('it may be saved already')
    const first = puts(server).map(({ request }) => request)
    expect(new Set(first).size).toBe(10)
    // The answers were lost, not the photos: the screen has loaded again and has them too.
    server.db.photos = []
    server.db.fileKeys = {}

    server.answerWith(null)
    server.sent.splice(0)
    let now = 0
    let most = 0
    const send = vi.mocked(fetch).getMockImplementation()
    if (send === undefined) throw new Error('No server')
    vi.mocked(fetch).mockImplementation(async (path, init) => {
      if (init?.method !== 'PUT') return send(path, init)
      most = Math.max(most, ++now)
      await new Promise((resolve) => setTimeout(resolve, 1))
      now--
      return send(path, init)
    })
    await press('Try all again')
    // The button has gone, and the focus went to the one that adds.
    expect(queryButton('Try all again')).toBeNull()
    expect(document.activeElement).toBe(button('Add photos'))
    for (let i = 0; i < 6; i++) await settle()

    expect(puts(server).map(({ request }) => request)).toEqual(first)
    expect(most).toBe(1)
    expect(pending()).toEqual([])
    expect(server.db.photos).toHaveLength(10)
  })

  it('leaves out those that cannot be tried again', async () => {
    const server = await openCar()
    answerUploads(server, (name) => new Response('<html>', { status: name === 'a.jpg' ? 413 : 503 }))
    await choose(...named('a', 'b'))
    // Only one of the two can be tried again.
    expect(pending()).toHaveLength(2)
    expect(queryButton('Try all again')).toBeNull()
    await choose(...named('c'))
    server.sent.splice(0)
    await press('Try all again')
    expect(puts(server).map(({ body }) => body.name)).toEqual(['b.jpg', 'c.jpg'])
  })
})

describe('the viewer', () => {
  it('goes to the next and the previous one by button and by key, and not around', async () => {
    await openCar(3)
    await press(/^Photo 1 of 3/)
    expect(button('Previous', viewer()).getAttribute('aria-disabled')).toBe('true')
    await press('Previous', viewer())
    key('ArrowLeft')
    expect(inViewer()).toBe('/api/files/1')
    // The title was read when it opened.
    expect(heardInViewer()).toBe('')

    await press('Next', viewer())
    expect(viewer()).toBe(screen.getByRole('dialog', { name: 'Photo 2 of 3' }))
    expect(heardInViewer()).toBe('Photo 2 of 3, added Dec 30, 2026')
    key('ArrowRight')
    expect(inViewer()).toBe('/api/files/3')
    // At the end it keeps the focus.
    expect(document.activeElement).toBe(button('Next', viewer()))
    expect(button('Next', viewer()).getAttribute('aria-disabled')).toBe('true')
    key('ArrowRight')
    await press('Next', viewer())
    expect(inViewer()).toBe('/api/files/3')
    expect(
      within(viewer()).getByRole('link', { name: 'Download' }).getAttribute('href'),
    ).toBe('/api/files/3')
  })

  it('leaves the arrows to the browser with another key, and to the question', async () => {
    await openCar(3)
    await press(/^Photo 2 of 3/)
    for (const held of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      expect(key('ArrowLeft', { [held]: true })).toBe(true)
    }
    await press('Delete photo', viewer())
    key('ArrowLeft')
    key('ArrowRight')
    expect(inViewer()).toBe('/api/files/2')
    await press('Cancel', question())
    key('ArrowLeft')
    expect(inViewer()).toBe('/api/files/1')
  })

  it('gives the focus to the photo that showed last when it closes', async () => {
    await openCar(3)
    await press(/^Photo 1 of 3/)
    await press('Next', viewer())
    await press('Close', viewer())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button(/^Photo 2 of 3/))
  })

  it('stays at its photo while others are added', async () => {
    const server = await openCar(2)
    server.hold({ uploads: true })
    await choose(...named('a'))
    await press(/^Photo 2 of 2/)
    await server.release()
    expect(viewer()).toBe(screen.getByRole('dialog', { name: 'Photo 2 of 3' }))
    expect(inViewer()).toBe('/api/files/2')
  })

  it('does not stay for another car', async () => {
    const server = await openCar(3)
    const other = makeCar({ id: 2, make: 'Honda', model: 'Fit' })
    server.answerWith((request) => {
      if (request === 'GET /api/cars/2') return jsonResponse(200, other)
      if (request !== 'GET /api/cars/2/photos') return undefined
      return jsonResponse(200, { photos: [makeFile(1, 'x.jpg'), makeFile(9, 'y.jpg')], can_add: true })
    })
    await press(/^Photo 2 of 3/)
    await press('Delete photo', viewer())
    act(() => {
      window.history.pushState(null, '', '/cars/2')
    })
    await settle()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Honda')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(tiles()).toEqual([1, 9])
    expect(document.querySelector('dialog')).toBeNull()
  })
})

describe('deleting a photo', () => {
  it.each([
    ['the first', 1, '/api/files/2', 'Photo 1 of 2'],
    ['a middle one', 2, '/api/files/3', 'Photo 2 of 2'],
    ['the last one', 3, '/api/files/2', 'Photo 2 of 2'],
  ])('asks, and after %s shows the one next to it', async (_, id, next, title) => {
    const server = await openCar(3)
    await press(new RegExp(`^Photo ${String(id)} of 3`))
    await press('Delete photo', viewer())
    expect(question().textContent).toContain('This cannot be undone.')
    expect(server.taken()).toEqual([])
    await press('Delete photo', question())

    expect(server.taken()).toContain(`DELETE /api/files/${String(id)}`)
    expect(screen.queryByRole('dialog', { name: 'Delete this photo?' })).toBeNull()
    expect(inViewer()).toBe(next)
    expect(viewer()).toBe(screen.getByRole('dialog', { name: title }))
    expect(heardInViewer()).toContain(title)
    expect(document.activeElement).toBe(button('Delete photo', viewer()))
    await press('Close', viewer())
    expect(document.activeElement).toBe(button(new RegExp(`^${title}`)))
  })

  it('closes after the only one, and gives the focus to the title of the part', async () => {
    await openCar(1)
    await press(/^Photo 1 of 1/)
    await deleteShown()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(part().textContent).toContain('No photos yet')
    expect(document.activeElement).toBe(heading())
    expect(toasts()).toBe('Deleted the photo')
  })

  it('takes it out of the grid at once, before the list has loaded again', async () => {
    const server = await openCar(2)
    await press(/^Photo 1 of 2/)
    await press('Delete photo', viewer())
    server.hold({ reads: true })
    await press('Delete photo', question())
    expect(tiles()).toEqual([2])
    await server.release()
    expect(tiles()).toEqual([2])
  })

  it('keeps the question and the photo when it fails', async () => {
    const server = await openCar(2)
    await press(/^Photo 1 of 2/)
    server.answerWith((request) =>
      request.startsWith('DELETE') ? jsonResponse(409, { detail: 'Not now.' }) : undefined,
    )
    await deleteShown()
    expect(within(question()).getByRole('alert').textContent).toContain('Not now.')
    expect(inViewer()).toBe('/api/files/1')
    expect(document.activeElement).toBe(button('Delete photo', question()))
  })

  it('counts one that was deleted already as deleted, and loads again', async () => {
    const server = await openCar(3)
    await press(/^Photo 1 of 3/)
    server.db.photos = server.db.photos.slice(2)
    await deleteShown()
    expect(lists(server.taken())).toBe(1)
    expect(inViewer()).toBe('/api/files/3')
    expect(viewer().textContent).not.toContain('Not found')
    expect(tiles()).toEqual([3])
  })

  it.each([
    ['no answer', offline],
    ['a 502', () => new Response('<html>', { status: 502 })],
  ])('moves on after %s when the list does not have it any more', async (_, reply) => {
    const server = await openCar(3)
    await press(/^Photo 2 of 3/)
    server.answerWith((request) => (request.startsWith('DELETE') ? reply() : undefined))
    await deleteShown()
    expect(lists(server.taken())).toBe(1)
    expect(screen.queryByRole('dialog', { name: 'Delete this photo?' })).toBeNull()
    expect(inViewer()).toBe('/api/files/3')
  })

  it('keeps asking after no answer when the list still has it', async () => {
    const server = await openCar(3)
    await press(/^Photo 2 of 3/)
    const { photos } = server.db
    // The request never arrived.
    Object.defineProperty(server.db, 'photos', { get: () => photos, set: () => undefined })
    server.answerWith((request) => (request.startsWith('DELETE') ? offline() : undefined))
    await deleteShown()
    expect(lists(server.taken())).toBe(1)
    expect(within(question()).getByRole('alert').textContent).toContain('Could not reach')
    expect(inViewer()).toBe('/api/files/2')
    expect(tiles()).toHaveLength(3)
  })

  it('lets go of one that was just sent, also when the answer is lost while others wait', async () => {
    const server = await openCar()
    // Only the second one waits for its answer.
    answerUploads(server, (name) => {
      if (name === 'a.jpg') server.hold({ uploads: true })
      return undefined
    })
    await choose(...named('a', 'b'))
    expect(tiles()).toEqual([100])
    await press(/^Photo 1 of 1/)
    server.answerWith((request) => (request.startsWith('DELETE') ? offline() : undefined))
    await deleteShown()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(tiles()).toEqual([])
    server.answerWith(null)
    await server.release()
    expect(tiles()).toEqual([101])
  })

  it('closes nothing that was opened after its viewer was closed', async () => {
    const server = await openCar(2)
    await press(/^Photo 1 of 2/)
    await press('Delete photo', viewer())
    server.hold({ writes: true })
    await press('Delete photo', question())
    await press('Cancel', question())
    await press('Close', viewer())
    await press('Add expense', screen.getByRole('region', { name: 'Expenses' }))
    await server.release()
    expect(screen.getByRole('dialog', { name: 'Add expense' })).toBeDefined()
    expect(tiles()).toEqual([2])
  })

  it('moves on when it was deleted on another device', async () => {
    const server = await openCar(3)
    await press(/^Photo 2 of 3/)
    await press('Delete photo', viewer())
    server.db.photos = server.db.photos.filter(({ id }) => id !== 2)
    awayFor(5)
    await settle()
    expect(screen.queryByRole('dialog', { name: 'Delete this photo?' })).toBeNull()
    expect(inViewer()).toBe('/api/files/3')
  })
})

describe('when the photos do not load', () => {
  const broken = (request: string) =>
    request === 'GET /api/cars/1/photos' ? jsonResponse(500, {}) : undefined

  it('says so in its part only, and Try again loads them', async () => {
    const server = startServer({ canAddFiles: true, photos: [makeFile(1, 'a.jpg')] })
    server.answerWith(broken)
    window.history.replaceState(null, '', '/cars/1')
    render(<App />)
    await settle()
    expect(within(part()).getByRole('alert').textContent).toContain('Could not load the photos')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(queryButton('Add photos')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add expense' })).toBeDefined()

    await press('Try again')
    expect(document.activeElement).toBe(button('Try again'))
    server.answerWith(null)
    await press('Try again')
    expect(tiles()).toEqual([1])
    expect(button('Add photos')).toBeDefined()
    expect(document.activeElement).toBe(heading())
  })

  it('keeps the photos and the button while they load again, and only the photos when that failed', async () => {
    const server = await openCar(2)
    const add = button('Add photos')
    add.focus()
    server.hold({ reads: true })
    awayFor(5)
    await settle()
    expect(button('Add photos')).toBe(add)
    expect(document.activeElement).toBe(add)
    await server.release()
    expect(document.activeElement).toBe(add)

    server.answerWith(broken)
    awayFor(5)
    await settle()
    expect(tiles()).toEqual([1, 2])
    expect(part().textContent).toContain('Could not load the photos')
    expect(queryButton('Add photos')).toBeNull()
    expect(document.activeElement).toBe(heading())

    // Not back before the API has said so again.
    server.hold({ reads: true })
    await press('Try again')
    expect(queryButton('Add photos')).toBeNull()
    await server.release()
  })

  it('says at one picture that it did not load, and tries it again with the list', async () => {
    const server = await openCar(2)
    const first = button(/^Photo 1 of 2/)
    const image = first.querySelector('img')
    if (image === null) throw new Error('No picture')
    fireEvent.error(image)
    expect(first.textContent).toContain('Could not load')
    expect(pictures()).toHaveLength(1)
    // It opens all the same.
    await press(/^Photo 1 of 2/)
    await press('Close', viewer())
    awayFor(5)
    await settle()
    expect(server.taken()).toContain('GET /api/cars/1/photos')
    expect(pictures()).toHaveLength(2)
  })
})

describe('when adding is off', () => {
  it('has no part without photos, and none while nothing says that it is on', async () => {
    const server = await openCar(0, { canAddFiles: false })
    expect(queryPart()).toBeNull()
    for (const can_add of [undefined, null, 'true', 1]) {
      server.answerWith((request) =>
        request === 'GET /api/cars/1/photos'
          ? jsonResponse(200, { photos: [], can_add })
          : undefined,
      )
      awayFor(5)
      await settle()
      expect(queryPart()).toBeNull()
    }
  })

  it('still opens and deletes what is there, then gives the focus to the title of the screen', async () => {
    await openCar(1, { canAddFiles: false })
    expect(queryButton('Add photos')).toBeNull()
    await press(/^Photo 1 of 1/)
    await deleteShown()
    expect(queryPart()).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })

  it('keeps what failed when it is turned off meanwhile, and says why', async () => {
    const server = await openCar()
    const detail = 'Adding files is off until backups with files are proven to restore.'
    answerUploads(server, () => jsonResponse(409, { detail }))
    server.db.canAddFiles = false
    button('Add photos').focus()
    await choose(...named('a'))
    expect(part().textContent).toContain(detail)
    expect(queryButton('Add photos')).toBeNull()
    expect(document.activeElement).toBe(heading())
    await press('Remove a.jpg')
    expect(queryPart()).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })
})

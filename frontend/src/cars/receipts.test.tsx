import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { MAX_FILE_BYTES } from '../api/files.ts'
import { shrink, type Shrunk } from '../files/shrink.ts'
import { forgetAll } from '../files/uploads.ts'
import { jsonResponse } from '../testing.ts'
import {
  awayFor,
  makeFile,
  makeRecords,
  returnToApp,
  setClock,
  settle,
  startServer,
  stopServer,
  type Records,
} from '../testing-server.ts'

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

/** The page of car 1, which has one expense: $45.00 of brake pads, with these receipts. */
async function openCar(names: string[] = [], changes: Partial<Records> = {}): Promise<Server> {
  const { expenses } = makeRecords()
  const files = names.map((name, i) => makeFile(i + 1, name))
  const server = startServer({
    canAddFiles: true,
    expenses: expenses.map((expense) => ({ ...expense, files })),
    ...changes,
  })
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  await settle()
  server.taken()
  return server
}

const photo = (name: string) => new File(['original'], name, { type: 'image/jpeg' })
const pdf = (name: string) => new File(['%PDF-'], name, { type: 'application/pdf' })
const answer = (status: number) => new Response('<html>', { status })

const sheet = () => screen.getByRole('dialog')
const receipts = () => within(sheet()).getByRole('region', { name: 'Receipts' })
const costs = () => screen.getByRole('region', { name: 'Expenses' })
const button = (name: string | RegExp, within_ = sheet()) =>
  within(within_).getByRole('button', { name })
const rows = () => within(receipts()).queryAllByRole('listitem').map((row) => row.textContent)
const toasts = () => document.querySelector('.toast-area')?.textContent

async function press(name: string | RegExp, within_?: HTMLElement) {
  const target = button(name, within_)
  target.focus()
  fireEvent.click(target)
  await settle()
}

/** With the button at its top. */
async function closeSheet() {
  const [close] = within(sheet()).getAllByRole('button', { name: 'Close' })
  if (close) fireEvent.click(close)
  await settle()
}

async function choose(...files: File[]) {
  const input = receipts().querySelector('input[type=file]')
  if (input === null) throw new Error('No picker')
  fireEvent.change(input, { target: { files } })
  await settle()
}

const type = (label: string, value: string) =>
  fireEvent.change(within(sheet()).getByLabelText(label), { target: { value } })

/** The sheet for a new expense of $80.00 for tires, with these files chosen. */
async function fillIn(...files: File[]) {
  await press('Add expense', costs())
  type('Amount', '80')
  type('Category', 'tires')
  if (files.length > 0) await choose(...files)
}

const openExpense = () => press(/Brake pads/, costs())

const uploads = (server: Server) => server.sent.filter(({ request }) => request.includes('/files/'))
const added = (server: Server) =>
  server.sent.filter(({ request }) => request === 'POST /api/cars/1/expenses')
const lists = (requests: string[]) =>
  requests.filter((request) => request === 'GET /api/cars/1/expenses').length
/** Answers the uploads like this, and everything else as always. */
function answerUploads(server: Server, reply: (name: string) => Response | Error | undefined) {
  let last = -1
  server.answerWith((request) => {
    if (!request.startsWith('PUT') || !request.includes('/files/')) return undefined
    last = server.sent.length - 1
    return reply(String(server.sent[last]?.body.name))
  })
}

describe('adding an expense with receipts', () => {
  it('saves the expense first, then sends the files one at a time', async () => {
    const server = await openCar()
    await fillIn(photo('front.jpg'), pdf('bill.pdf'), photo('back.jpg'))
    expect(receipts().textContent).toContain('Added when you save.')
    expect(rows()).toHaveLength(3)
    expect(server.taken()).not.toContainEqual(expect.stringContaining('PUT'))

    server.hold({ uploads: true })
    await press('Save')

    // The form has gone, so nothing can add the expense again.
    expect(within(sheet()).queryByRole('button', { name: /^Save/ })).toBeNull()
    expect(sheet().textContent).toContain('Added $80.00 for tires.')
    expect(within(receipts()).getByRole('status').textContent).toBe('Sending 1 of 3…')
    expect(uploads(server)).toHaveLength(1)
    // Nor did the focus go to the top of the page with it.
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { name: 'Receipts' }))

    await server.release()

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts()).toContain('Added $80.00 for tires with 3 receipts')
    expect(uploads(server).map(({ body }) => body.name)).toEqual([
      'front.jpg',
      'bill.pdf',
      'back.jpg',
    ])
    expect(added(server)).toHaveLength(1)
    expect(button(/Tires/, costs()).textContent).toContain('3 receipts')
    // After the expense, and once more after the last file.
    expect(lists(server.taken())).toBe(2)
  })

  it('reads out how far it is', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'), photo('b.jpg'))
    // Only the second one waits for its answer.
    answerUploads(server, () => {
      server.hold({ uploads: true })
      return undefined
    })
    await press('Save')
    expect(within(receipts()).getByRole('status').textContent).toBe('Sending 2 of 2…')
  })

  it('tries only the failed file again, with its key, and never adds the expense twice', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'))
    answerUploads(server, (name) =>
      name === 'b.jpg' ? jsonResponse(422, { detail: 'This photo is damaged.' }) : undefined,
    )
    await press('Save')

    expect(sheet().textContent).toContain('The expense is saved. 1 of 3 receipts was not added.')
    expect(receipts().textContent).toContain('Not added. This photo is damaged.')
    expect(within(sheet()).getAllByRole('button', { name: /Try again/ })).toHaveLength(1)
    const first = uploads(server)[1]?.request

    server.answerWith(null)
    server.sent.splice(0)
    server.hold({ uploads: true })
    await press('Try again: b.jpg')
    // Busy, and it keeps the focus.
    expect(button('Try again: b.jpg').getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button('Try again: b.jpg'))
    await server.release()

    expect(uploads(server).map(({ request }) => request)).toEqual([first])
    expect(added(server)).toHaveLength(0)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts()).toContain('Added $80.00 for tires with 3 receipts')
    expect(server.db.expenses).toHaveLength(2)
  })

  it('keeps what was typed and chosen when the expense is refused', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'))
    server.answerWith((request) =>
      request.startsWith('POST') ? jsonResponse(409, { detail: 'No.' }) : undefined,
    )
    await press('Save')

    expect(within(sheet()).getByLabelText('Amount')).toHaveProperty('value', '80.00')
    expect(rows()).toHaveLength(1)
    expect(uploads(server)).toHaveLength(0)

    server.answerWith(null)
    await press('Save')
    expect(uploads(server)).toHaveLength(1)
    expect(server.db.expenses).toHaveLength(2)
  })

  it('starts the next expense with an empty list, and tells below it what failed', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'), photo('b.jpg'))
    answerUploads(server, (name) => (name === 'b.jpg' ? answer(503) : undefined))
    await press('Save and add another')

    expect(rows()).toHaveLength(0)
    expect(within(sheet()).getByLabelText('Amount')).toHaveProperty('value', '')
    expect(sheet().textContent).toContain('Receipts of $80.00 for tires: 1 receipt was not added.')
    type('Amount', '12')

    server.answerWith(null)
    await press('Try again: b.jpg')
    expect(sheet().textContent).not.toContain('Receipts of')
    // Its button has gone, and the form is as it was.
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { name: 'Add expense' }))
    expect(within(sheet()).getByLabelText('Amount')).toHaveProperty('value', '12.00')
    expect(added(server)).toHaveLength(1)
  })

  it('tells what failed for each expense, in the sheet while it is open and in a toast after', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'))
    answerUploads(server, (name) => (name === 'a.jpg' ? answer(503) : undefined))
    await press('Save and add another')
    type('Amount', '12')
    type('Category', 'tires')
    await choose(photo('b.jpg'))
    await press('Save and add another')

    expect(sheet().textContent).toContain('Receipts of $80.00 for tires: 1 receipt was not added.')
    expect(toasts()).toBe('')
    await closeSheet()
    expect(toasts()).toContain('1 receipt was not added to $80.00 for tires.')
    expect(server.db.expenses).toHaveLength(3)
  })

  it('forgets the files of a form that is closed without saving', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'))
    await closeSheet()
    await press('Add expense', costs())
    expect(rows()).toHaveLength(0)
    expect(uploads(server)).toHaveLength(0)
  })

  it('adds one without receipts as before', async () => {
    await openCar()
    await fillIn()
    await press('Save')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts()).toBe('Added $80.00 for tires')
  })
})

it('sends the small JPEG of a photo, not the original, and a PDF as it is', async () => {
  await openCar()
  await openExpense()
  const bill = pdf('bill.pdf')
  await choose(photo('a.jpg'), bill)
  const bodies = vi
    .mocked(fetch)
    .mock.calls.flatMap(([, init]) => (init?.body instanceof Blob ? [init.body] : []))
  expect(bodies).toHaveLength(2)
  expect(bodies[0]).toBe(small.jpeg)
  expect(bodies[1]).toBe(bill)
})

describe('sending a file again', () => {
  it.each([
    ['a timeout', () => new DOMException('Too late', 'TimeoutError')],
    ['no connection', () => new TypeError('Failed to fetch')],
    ['a 500', () => answer(500)],
    ['a 502', () => answer(502)],
    ['a 504', () => answer(504)],
  ])('after %s that came once it was saved ends with one row', async (_, reply) => {
    const server = await openCar()
    await openExpense()
    answerUploads(server, reply)
    await choose(photo('a.jpg'))
    expect(receipts().textContent).toContain('it may be saved already')
    expect(receipts().textContent).not.toContain('HTTP')

    server.answerWith(null)
    await press('Try again: a.jpg')

    const [first, second] = uploads(server)
    expect(second?.request).toBe(first?.request)
    expect(rows()).toHaveLength(1)
    expect(server.db.expenses[0]?.files).toHaveLength(1)
    // Its button went, so the focus is nearby.
    expect(document.activeElement).toBe(button('Add photo or PDF'))
  })

  it('after a 503 says that the server is busy, not that it may be saved', async () => {
    const server = await openCar()
    await openExpense()
    answerUploads(server, () => jsonResponse(503, { detail: 'x' }, { 'Retry-After': '20' }))
    await choose(photo('a.jpg'))
    expect(receipts().textContent).toContain('The server is busy.')
    expect(receipts().textContent).not.toContain('saved already')
    expect(uploads(server)).toHaveLength(1)
  })

  it('has 120 seconds for a file, and 8 for anything else', async () => {
    await openCar()
    await openExpense()
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await choose(photo('a.jpg'))
    expect(timeout.mock.calls[0]).toEqual([120_000])
    expect(timeout.mock.calls.slice(1).every(([ms]) => ms === 8000)).toBe(true)
  })
})

describe('a file that cannot be added', () => {
  it('is not sent when the browser knows that it is too large', async () => {
    const server = await openCar()
    await openExpense()
    const large = pdf('large.pdf')
    Object.defineProperty(large, 'size', { value: MAX_FILE_BYTES + 1 })
    await choose(large, photo('a.jpg'))

    expect(receipts().textContent).toContain('Not added. This file is larger than 20 MB.')
    expect(within(sheet()).queryByRole('button', { name: /Try again/ })).toBeNull()
    expect(uploads(server).map(({ body }) => body.name)).toEqual(['a.jpg'])
  })

  it('says so in words when nginx refuses it with a page', async () => {
    const server = await openCar()
    await openExpense()
    answerUploads(server, () => answer(413))
    await choose(photo('a.jpg'))
    expect(receipts().textContent).toContain('Not added. This file is larger than 20 MB.')
    expect(receipts().textContent).not.toContain('413')
  })

  it('shows the words of the API at that file, and goes on with the next', async () => {
    const server = await openCar()
    await openExpense()
    const detail = 'An expense has at most 10 files.'
    answerUploads(server, (name) => (name === 'a.jpg' ? jsonResponse(409, { detail }) : undefined))
    await choose(photo('a.jpg'), photo('b.jpg'))
    expect(rows().find((row) => row.includes('a.jpg'))).toContain(detail)
    expect(server.db.expenses[0]?.files.map((file) => file.original_name)).toEqual(['b.jpg'])

    await press('Remove a.jpg')
    expect(rows()).toHaveLength(1)
  })

  it('is sent as it is when the browser cannot open it', async () => {
    vi.mocked(shrink).mockResolvedValue(null)
    const server = await openCar()
    await openExpense()
    const heic = new File(['heic'], 'IMG_1.HEIC', { type: 'image/heic' })
    const fetchMock = vi.mocked(fetch)
    await choose(heic)
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')?.[1]?.body).toBe(heic)
    expect(uploads(server)[0]?.body.name).toBe('IMG_1.HEIC')
  })

  it('has no Try again when the expense was deleted meanwhile', async () => {
    const server = await openCar()
    await openExpense()
    server.db.expenses = []
    await choose(photo('a.jpg'), photo('b.jpg'))
    expect(uploads(server)).toHaveLength(1)
    expect(rows()).toHaveLength(2)
    expect(receipts().textContent).toContain('Not added. The expense was deleted.')
    expect(within(sheet()).queryByRole('button', { name: /Try again/ })).toBeNull()
  })

  it('says in the toast that the expense is gone, when its sheet was closed', async () => {
    const server = await openCar()
    await openExpense()
    server.hold({ uploads: true })
    await choose(photo('a.jpg'), photo('b.jpg'))
    await closeSheet()
    server.db.expenses = []
    await server.release()
    expect(toasts()).toContain('The expense was deleted. 2 receipts were not added.')
    expect(uploads(server)).toHaveLength(1)
  })
})

describe('editing an expense', () => {
  it('saves a file right away, and leaves what is typed and the focus alone', async () => {
    const server = await openCar(['old.jpg'])
    await openExpense()
    expect(receipts().textContent).toContain('Added and deleted right away.')
    type('Vendor', 'Pep Boys')
    server.hold({ uploads: true })
    await choose(photo('new.jpg'))
    const amount = within(sheet()).getByLabelText('Amount')
    amount.focus()
    type('Amount', '46')
    await server.release()

    expect(rows()).toHaveLength(2)
    expect(within(receipts()).getByRole('status').textContent).toBe('Added 1 receipt.')
    expect(document.activeElement).toBe(amount)
    expect(amount).toHaveProperty('value', '46')
    expect(within(sheet()).getByLabelText('Vendor')).toHaveProperty('value', 'Pep Boys')
    expect(server.taken()).not.toContain('PATCH /api/expenses/1')
  })

  it('asks before deleting a receipt, and gives the focus a place nearby', async () => {
    const server = await openCar(['a.jpg', 'b.pdf'])
    await openExpense()
    type('Vendor', 'Pep Boys')
    await press('Delete a.jpg')
    const question = screen.getByRole('dialog', { name: 'Delete this receipt?' })
    expect(question.textContent).toContain('This cannot be undone.')
    expect(server.taken()).not.toContain('DELETE /api/files/1')
    await press('Delete receipt', question)

    expect(rows()).toHaveLength(1)
    expect(document.activeElement).toBe(button('Add photo or PDF'))
    expect(within(sheet()).getByLabelText('Vendor')).toHaveProperty('value', 'Pep Boys')
  })

  it('opens a photo whole with Download, and downloads a PDF', async () => {
    await openCar(['a.jpg', 'b.pdf'])
    await openExpense()
    expect(within(receipts()).getByRole('link', { name: /b\.pdf/ })).toHaveProperty(
      'pathname',
      '/api/files/2',
    )
    await press(/^a\.jpg/)
    const viewer = screen.getByRole('dialog', { name: 'Receipt' })
    const image = within(viewer).getByRole('img', { name: 'a.jpg' })
    expect(image.getAttribute('src')).toBe('/api/files/1')
    // Its name is left to the API: a photo is always a .jpg by now.
    expect(within(viewer).getByRole('link', { name: 'Download' }).getAttribute('download')).toBe('')

    fireEvent.error(image)
    expect(within(viewer).getByRole('alert').textContent).toContain('Could not load')
    fireEvent.click(within(viewer).getByRole('button', { name: 'Try again' }))
    expect(within(viewer).getByRole('img', { name: 'a.jpg' })).toBeDefined()
  })

  it('stays open when the file menu of the phone is closed without choosing', async () => {
    await openCar()
    await openExpense()
    const input = receipts().querySelector('input')
    if (input === null) throw new Error('No picker')
    fireEvent(input, new Event('cancel', { bubbles: true }))
    await settle()
    expect(receipts()).toBeDefined()
  })

  it('leaves everything as it is when the app was away for 5 minutes', async () => {
    const server = await openCar()
    await openExpense()
    type('Vendor', 'Pep Boys')
    answerUploads(server, () => new TypeError('Failed to fetch'))
    await choose(photo('a.jpg'))
    server.answerWith(null)
    server.taken()
    awayFor(6)
    await settle()
    expect(lists(server.taken())).toBe(1)
    expect(within(sheet()).getByLabelText('Vendor')).toHaveProperty('value', 'Pep Boys')
    expect(button('Try again: a.jpg')).toBeDefined()
  })
})

describe('leaving while files are sent', () => {
  it('goes on after the sheet is closed, and a toast says how it ended', async () => {
    const server = await openCar()
    await openExpense()
    server.hold({ uploads: true })
    await choose(photo('a.jpg'), photo('b.jpg'))
    await closeSheet()
    await server.release()
    expect(toasts()).toContain('Added 2 receipts to $45.00 for parts')
    expect(button(/Brake pads/, costs()).textContent).toContain('2 receipts')
  })

  it('says what failed until it is closed, and so does the row of the expense', async () => {
    const server = await openCar()
    await openExpense()
    server.hold({ uploads: true })
    answerUploads(server, (name) => (name === 'b.jpg' ? answer(503) : undefined))
    await choose(photo('a.jpg'), photo('b.jpg'))
    await closeSheet()
    await server.release()
    expect(toasts()).toContain(
      '1 of 2 receipts was not added to $45.00 for parts. Open the expense to try again.',
    )
    expect(button(/Brake pads/, costs()).textContent).toContain('1 receipt · 1 not added')

    server.answerWith(null)
    await openExpense()
    await press('Try again: b.jpg')
    await closeSheet()
    expect(button(/Brake pads/, costs()).textContent).not.toContain('not added')
  })

  it('does not close another sheet that was opened meanwhile', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'))
    server.hold({ uploads: true })
    await press('Save')
    await closeSheet()
    await openExpense()
    await server.release()
    expect(screen.getByRole('dialog', { name: 'Edit expense' })).toBeDefined()
    expect(server.db.expenses[0]?.files).toHaveLength(1)
  })

  it('sends the files of an expense whose sheet was closed while it was saved', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'))
    server.hold({ writes: true })
    await press('Save')
    await closeSheet()
    await server.release()
    expect(added(server)).toHaveLength(1)
    expect(server.db.expenses[0]?.files).toHaveLength(1)
    expect(toasts()).toContain('Added 1 receipt to $80.00 for tires')
  })

  it('says so when all of its files were too large to send', async () => {
    const server = await openCar()
    const large = pdf('large.pdf')
    Object.defineProperty(large, 'size', { value: MAX_FILE_BYTES + 1 })
    await fillIn(large)
    server.hold({ writes: true })
    await press('Save')
    await closeSheet()
    await server.release()
    expect(uploads(server)).toHaveLength(0)
    expect(toasts()).toContain(
      '1 receipt was not added to $80.00 for tires. Open the expense to try again.',
    )
    expect(button(/Tires/, costs()).textContent).toContain('1 not added')
  })

  it('says so when that expense was not saved', async () => {
    const server = await openCar()
    await fillIn(photo('a.jpg'))
    server.hold({ writes: true })
    server.answerWith((request) =>
      request.startsWith('POST') ? jsonResponse(409, { detail: 'No.' }) : undefined,
    )
    await press('Save')
    await closeSheet()
    await server.release()
    expect(toasts()).toContain('Could not add $80.00 for tires and its receipts. No.')
    expect(uploads(server)).toHaveLength(0)
  })

  describe('and a photo is still being made smaller', () => {
    let finish: (made: Shrunk) => void
    beforeEach(() => {
      vi.mocked(shrink).mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
    })
    const finishShrinking = async () => {
      act(() => {
        finish(small)
      })
      await settle()
    }

    it('sends it afterwards when it was chosen for a saved expense', async () => {
      const server = await openCar()
      await openExpense()
      await choose(photo('a.jpg'))
      await closeSheet()
      expect(uploads(server)).toHaveLength(0)
      await finishShrinking()
      expect(uploads(server)).toHaveLength(1)
      expect(toasts()).toContain('Added 1 receipt to $45.00 for parts')
    })

    it('sends it afterwards when its expense was just saved', async () => {
      const server = await openCar()
      await fillIn(photo('a.jpg'))
      await press('Save')
      await closeSheet()
      await finishShrinking()
      expect(server.db.expenses[0]?.files).toHaveLength(1)
    })

    it('forgets it when the expense was not saved', async () => {
      const server = await openCar()
      await fillIn(photo('a.jpg'))
      await closeSheet()
      await finishShrinking()
      expect(uploads(server)).toHaveLength(0)
    })

    it('makes one smaller at a time', async () => {
      await openCar()
      await openExpense()
      await choose(photo('a.jpg'), photo('b.jpg'))
      expect(shrink).toHaveBeenCalledTimes(1)
      await finishShrinking()
      expect(shrink).toHaveBeenCalledTimes(2)
      await finishShrinking()
    })
  })
})

describe('an upload that takes long', () => {
  it('does not hold back any other form', async () => {
    const server = await openCar()
    await openExpense()
    server.hold({ uploads: true })
    await choose(photo('a.jpg'))
    await closeSheet()

    // A form that starts from something saved, and saves it.
    await press(/^Title received/, document.body)
    fireEvent.change(within(sheet()).getByLabelText('Note'), { target: { value: 'In the safe' } })
    await press('Save')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(server.db.paperwork[0]?.note).toBe('In the safe')

    // The next one starts at once as well.
    await openExpense()
    type('Amount', '50')
    await press('Save')
    expect(server.db.expenses[0]?.amount_cents).toBe(5000)
    expect(server.db.expenses[0]?.files).toHaveLength(0)

    await server.release()
    expect(server.db.expenses[0]?.files).toHaveLength(1)
  })
})

describe('deleting an expense', () => {
  it('without receipts deletes at once, with Undo', async () => {
    const server = await openCar()
    await openExpense()
    await press('Delete expense')
    expect(server.db.expenses).toHaveLength(0)
    expect(toasts()).toContain('Undo')
  })

  it('with receipts asks, says how many go, and has no Undo', async () => {
    const server = await openCar(['a.jpg', 'b.pdf'])
    await openExpense()
    await press('Delete expense')
    const question = screen.getByRole('dialog', { name: 'Delete this expense?' })
    expect(question.textContent).toContain('This also deletes 2 receipts. This cannot be undone.')
    expect(server.db.expenses).toHaveLength(1)
    await press('Delete expense', question)

    expect(server.taken()).toContain('DELETE /api/expenses/1?with_files=true')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts()).toBe('Deleted the expense and 2 receipts')
    expect(document.activeElement).toBe(button('Add expense', costs()))
  })

  it('that has receipts the screen does not know of loads again, and then asks', async () => {
    const server = await openCar()
    await openExpense()
    const [expense] = server.db.expenses
    if (expense) expense.files = [makeFile(1, 'a.jpg')]
    const detail = 'This expense has 1 file. Deleting it deletes them for good.'
    server.answerWith((request) =>
      request === 'DELETE /api/expenses/1' ? jsonResponse(409, { detail }) : undefined,
    )
    await press('Delete expense')
    expect(sheet().textContent).toContain(detail)
    expect(server.db.expenses).toHaveLength(1)
    await press('Delete expense')
    expect(screen.getByRole('dialog', { name: 'Delete this expense?' }).textContent).toContain(
      'This also deletes 1 receipt.',
    )
  })

  it('that fails while a file waits brings the file back as failed, and does not send it', async () => {
    const server = await openCar()
    await openExpense()
    server.hold({ uploads: true })
    await choose(photo('a.jpg'), photo('b.jpg'))
    await press('Delete expense')
    const question = screen.getByRole('dialog', { name: 'Delete this expense?' })
    expect(question.textContent).toContain('This also deletes 2 receipts.')
    server.answerWith((request) =>
      request.startsWith('DELETE') ? new Response(null, { status: 409 }) : undefined,
    )
    await press('Delete expense', question)
    expect(within(question).getByRole('alert')).toBeDefined()
    await press('Cancel', question)

    expect(within(sheet()).getAllByRole('button', { name: /Try again/ })).toHaveLength(2)
    expect(uploads(server)).toHaveLength(1)
    // By hand it goes.
    server.answerWith(null)
    await press('Try again: b.jpg')
    await server.release()
    expect(uploads(server)).toHaveLength(2)
  })
})

describe('when adding is off', () => {
  it('has no part Receipts without files, for a new expense and an old one', async () => {
    await openCar([], { canAddFiles: false })
    await openExpense()
    expect(within(sheet()).queryByRole('region', { name: 'Receipts' })).toBeNull()
    await closeSheet()
    await press('Add expense', costs())
    expect(within(sheet()).queryByRole('region', { name: 'Receipts' })).toBeNull()
  })

  it('still opens and deletes what is there', async () => {
    const server = await openCar(['a.jpg', 'b.jpg'], { canAddFiles: false })
    await openExpense()
    expect(within(receipts()).queryByRole('button', { name: 'Add photo or PDF' })).toBeNull()
    await press(/^a\.jpg/)
    await press('Close', screen.getByRole('dialog', { name: 'Receipt' }))
    await press('Delete a.jpg')
    await press('Delete receipt', screen.getByRole('dialog', { name: 'Delete this receipt?' }))
    expect(server.db.expenses[0]?.files).toHaveLength(1)
    // There is no button to add one, so the focus goes to the heading.
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { name: 'Receipts' }))
  })
})

describe('when the login ends', () => {
  const logIn = async (email: string) => {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'made-up' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    await settle()
  }
  /** Two files, of which the first gets a 401, and then this user logs in. */
  async function loseLogin(server: Server, next: string) {
    await openExpense()
    answerUploads(server, () => jsonResponse(401, { detail: 'Not logged in' }))
    await choose(photo('a.jpg'), photo('b.jpg'))
    expect(screen.getByLabelText('Email')).toBeDefined()
    expect(uploads(server)).toHaveLength(1)
    server.answerWith((request) =>
      request === 'POST /api/auth/login' ? jsonResponse(200, { email: next }) : undefined,
    )
    await logIn(next)
  }

  it('keeps the files for the same user, who can try them again', async () => {
    const server = await openCar()
    await loseLogin(server, 'owner@example.com')
    expect(toasts()).toContain('Your login ended, so 2 files were not added.')
    expect(uploads(server)).toHaveLength(1)
    expect(button(/Brake pads/, costs()).textContent).toContain('2 not added')

    await openExpense()
    await press('Try again: a.jpg')
    expect(uploads(server)[1]?.request).toBe(uploads(server)[0]?.request)
    expect(server.db.expenses[0]?.files).toHaveLength(1)
  })

  it('forgets them when another user logs in, also for the same expense number', async () => {
    const server = await openCar()
    await loseLogin(server, 'other@example.com')
    expect(toasts()).toBe('')
    expect(button(/Brake pads/, costs()).textContent).not.toContain('not added')
    await openExpense()
    expect(rows()).toHaveLength(0)
    expect(uploads(server)).toHaveLength(1)
  })
})

it('puts no name of a file in an address, a key or the console', async () => {
  const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  )
  const server = await openCar()
  await openExpense()
  answerUploads(server, () => answer(500))
  await choose(photo('Straße & Söhne 1.jpg'))
  server.answerWith(null)
  await press(/^Try again/)

  expect(server.db.expenses[0]?.files[0]?.original_name).toBe('Straße & Söhne 1.jpg')
  for (const { request } of server.sent) expect(decodeURI(request)).not.toMatch(/Stra|jpg/)
  expect(uploads(server)[0]?.request).toMatch(/\/files\/[0-9a-f-]{36}$/)
  for (const spy of said) expect(spy).not.toHaveBeenCalled()
})

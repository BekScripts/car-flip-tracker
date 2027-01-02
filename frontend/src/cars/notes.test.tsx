import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Note } from '../api/notes.ts'
import App from '../App.tsx'
import type { Stage } from '../domain/stages.ts'
import { jsonResponse, makeCar } from '../testing.ts'
import { awayFor, choose, settle, startServer, stopServer, type Records } from '../testing-server.ts'
import css from './sections/CarNotes.css?raw'

afterEach(async () => {
  await stopServer()
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

// All made up: no real car, seller or person.
const note = (id: number, body: string, fields: Partial<Note> = {}): Note => ({
  id,
  body,
  created_at: '2026-11-20T01:30:00.123456Z',
  updated_at: '2026-11-20T01:30:00.123456Z',
  ...fields,
})
const KEYS = note(31, 'Two keys')

async function open(changes: Partial<Records> = {}) {
  const server = startServer({ notes: [KEYS], ...changes })
  window.history.replaceState(null, '', '/cars/1')
  render(<App />)
  await settle()
  return server
}

const section = () => screen.getByRole('region', { name: 'Notes' })
const field = () => within(section()).getByLabelText<HTMLTextAreaElement>('New note')
const dialog = () => screen.getByRole('dialog')
const inSheet = () => within(dialog()).getByLabelText<HTMLTextAreaElement>('Note')
const type = (into: HTMLElement, value: string) => {
  fireEvent.change(into, { target: { value } })
}
const press = async (name: string | RegExp, inside: HTMLElement = section()) => {
  const button = within(inside).getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
  await settle()
}
const rows = () => within(section()).queryAllByRole('listitem')
const texts = () => rows().map((row) => row.querySelector('.car-note__text')?.textContent)
const alertOf = (inside: HTMLElement) => within(inside).getByRole('alert').textContent

const ADD = 'POST /api/cars/1/notes'
const CHANGE = 'PUT /api/cars/1/notes/31'
const EDIT = /^Edit the note of/
const DELETE = /^Delete the note of/
const conflict = () => jsonResponse(409, { detail: 'This note was changed meanwhile.' })

/** The note is changed on another device. */
const NEWER = note(31, 'Three keys\nand a fob', { updated_at: '2026-11-21T10:00:00.654321Z' })

describe('the notes of a car', () => {
  it('shows each with its time in the time zone of the app, and its text as typed', async () => {
    const typed = 'Line one\n  <b>two</b> <script>alert(1)</script>\n\nhttps://example.com'
    await open({
      notes: [note(33, typed), note(32, 'Changed', { updated_at: '2026-11-20T01:30:00.123457Z' })],
    })

    // In New York it was still the day before.
    expect(rows()[0]?.textContent.replace(/\s/g, ' ')).toContain('Nov 19, 2026, 8:30 PM')
    expect(rows()[0]?.textContent).not.toContain('edited')
    expect(rows()[1]?.textContent).toContain(' · edited')
    expect(texts()).toEqual([typed, 'Changed'])
    expect(section().querySelector('b, script, a')).toBeNull()
  })

  it('keeps the line breaks and spaces on the screen, and breaks a long word', () => {
    // jsdom does not lay out the page.
    const rule = /^\.car-note__text \{([^}]*)\}/m.exec(css)?.[1]
    expect(rule).toContain('white-space: pre-wrap;')
    expect(rule).toContain('overflow-wrap: anywhere;')
  })

  it.each<Stage>(['bidding', 'bought', 'shipping', 'repair', 'listed', 'sold', 'lost'])(
    'is there in %s',
    async (stage) => {
      await open({
        car: makeCar({
          stage,
          purchase_price_cents: 900000,
          purchase_date: '2026-11-01',
          sale_price_cents: 1150000,
          sale_date: '2026-12-01',
        }),
      })
      expect(texts()).toEqual(['Two keys'])
      // First, or right under the result of a sold car.
      const place = stage === 'sold' ? 1 : 0
      expect(document.querySelectorAll('.car__column:first-child > section')[place]).toBe(section())
    },
  )

  it('keeps what is typed when the car was sold meanwhile', async () => {
    const server = await open()
    type(field(), 'Half a no')
    server.db.car = makeCar({
      stage: 'sold',
      purchase_price_cents: 900000,
      purchase_date: '2026-11-01',
      sale_price_cents: 1150000,
      sale_date: '2026-12-01',
    })
    awayFor(5)
    await settle()
    expect(screen.getByRole('region', { name: 'Result' })).toBeDefined()
    expect(field().value).toBe('Half a no')
  })

  it('says in one line that there are none', async () => {
    await open({ notes: [] })
    expect(within(section()).getByText('No notes yet.')).toBeDefined()
    expect(rows()).toEqual([])
  })

  it('says when they cannot be loaded, and Try again loads them', async () => {
    const server = startServer({ notes: [KEYS] })
    server.answerWith((request) =>
      request === 'GET /api/cars/1/notes' ? new TypeError('Failed to fetch') : undefined,
    )
    window.history.replaceState(null, '', '/cars/1')
    render(<App />)
    await settle()
    expect(alertOf(section())).toContain('Could not load the notes')
    // A note can still be added.
    expect(field()).toBeDefined()

    server.answerWith(null)
    await press('Try again')
    expect(texts()).toEqual(['Two keys'])
    expect(document.activeElement).toBe(within(section()).getByRole('heading', { name: 'Notes' }))
  })
})

describe('adding a note', () => {
  it('needs no sheet, and empties the field', async () => {
    const server = await open()
    type(field(), 'New tires\n\nfrom the shop')
    await press('Add note')

    expect(server.bodyOf(ADD)).toEqual({
      key: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
      body: 'New tires\n\nfrom the shop',
    })
    expect(texts()).toEqual(['New tires\n\nfrom the shop', 'Two keys'])
    expect(field().value).toBe('')
    expect(screen.getByText('Added the note')).toBeDefined()
  })

  it('sends one note for two presses, and keeps what is typed meanwhile', async () => {
    const server = await open()
    type(field(), 'New tires')
    server.hold({ writes: true })
    await press('Add note')
    await press('Saving…')
    type(field(), 'New tires and')
    await server.release()

    expect(server.taken().filter((request) => request === ADD)).toHaveLength(1)
    expect(field().value).toBe('New tires and')
    // That one is another note, so it gets a key of its own.
    await press('Add note')
    expect(texts()).toEqual(['New tires and', 'New tires', 'Two keys'])
  })

  it.each([
    ['no answer', () => new TypeError('Failed to fetch')],
    ['a server error after saving', () => jsonResponse(500, {})],
  ])('adds it once when it is added again after %s', async (_, answer) => {
    const server = await open()
    type(field(), 'New tires')
    // Saved, but the answer never says so.
    server.answerWith((request) => (request === ADD ? answer() : undefined))
    await press('Add note')
    expect(alertOf(section())).toContain('You can add it again: it is never added twice.')
    expect(field().value).toBe('New tires')
    const { key } = server.bodyOf(ADD) ?? {}

    server.answerWith(null)
    await press('Add note')

    expect(server.bodyOf(ADD)?.key).toBe(key)
    expect(server.db.notes.map(({ body }) => body)).toEqual(['New tires', 'Two keys'])
    expect(texts()).toEqual(['New tires', 'Two keys'])
    expect(field().value).toBe('')
  })

  it('keeps a text that was changed after no answer, and adds it as another note', async () => {
    const server = await open()
    type(field(), 'New tires')
    server.answerWith((request) => (request === ADD ? new TypeError('Failed to fetch') : undefined))
    await press('Add note')
    const { key } = server.bodyOf(ADD) ?? {}

    type(field(), 'New tires, four of them')
    server.answerWith((request) =>
      request === ADD ? jsonResponse(409, { detail: 'Already added' }) : undefined,
    )
    await press('Add note')
    expect(server.bodyOf(ADD)?.key).toBe(key)
    expect(alertOf(section())).toContain('The text from before was added after all')
    expect(field().value).toBe('New tires, four of them')
    expect(texts()).toEqual(['New tires', 'Two keys'])

    server.answerWith(null)
    await press('Add note')
    expect(server.bodyOf(ADD)?.key).not.toBe(key)
    expect(texts()).toEqual(['New tires, four of them', 'New tires', 'Two keys'])
  })

  it('shows what is wrong with the text, and keeps it', async () => {
    const server = await open()
    const long = '🚗'.repeat(4001)
    type(field(), long)
    // An emoji is one character, as the API counts.
    expect(section().textContent).toContain('4,001 of at most 4,000 characters')
    expect(field().maxLength).toBe(-1)
    const message = 'At most 4,000 characters. This has 4,001.'
    server.answerWith((request) =>
      request === ADD
        ? jsonResponse(422, { detail: [{ loc: ['body', 'body'], msg: `Value error, ${message}` }] })
        : undefined,
    )
    await press('Add note')

    expect(within(section()).getByText(message)).toBeDefined()
    expect(field().value).toBe(long)
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field())
  })

  it('only counts near the limit', async () => {
    await open()
    type(field(), 'a'.repeat(3600))
    expect(section().textContent).not.toContain('characters')
    type(field(), 'a'.repeat(3601))
    expect(section().textContent).toContain('3,601 of at most 4,000 characters')
  })
})

describe('changing a note', () => {
  it('starts from its text, and sends the time exactly as it came', async () => {
    const server = await open()
    await press(EDIT)
    expect(inSheet().value).toBe('Two keys')
    type(inSheet(), 'One key')
    await press('Save', dialog())

    expect(server.bodyOf(CHANGE)).toEqual({
      body: 'One key',
      updated_at: '2026-11-20T01:30:00.123456Z',
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(texts()).toEqual(['One key'])
  })

  /** The sheet, after saving "My text" was refused because of the newer one. */
  async function changedMeanwhile() {
    const server = await open()
    await press(EDIT)
    type(inSheet(), 'My text')
    server.db.notes = [NEWER]
    server.answerWith((request) => (request === CHANGE ? conflict() : undefined))
    await press('Save', dialog())
    return server
  }

  it('keeps what was typed when it was changed meanwhile, and shows the newer text', async () => {
    const server = await changedMeanwhile()

    expect(alertOf(dialog())).toContain('This note was changed meanwhile.')
    expect(inSheet().value).toBe('My text')
    const newer = within(dialog()).getByRole('region', { name: 'Newer text' })
    expect(newer.querySelector('p')?.textContent).toBe(NEWER.body)
    expect(texts()).toEqual([NEWER.body])

    // Saving again replaces the newer one, which was shown.
    server.answerWith(null)
    await press('Save', dialog())
    expect(server.bodyOf(CHANGE)).toEqual({ body: 'My text', updated_at: NEWER.updated_at })
    expect(texts()).toEqual(['My text'])
  })

  it('takes the newer text when asked', async () => {
    await changedMeanwhile()
    await press('Use the newer text', dialog())

    expect(inSheet().value).toBe(NEWER.body)
    expect(within(dialog()).queryByRole('region', { name: 'Newer text' })).toBeNull()
    expect(document.activeElement).toBe(inSheet())
  })

  it('never replaces a newer text that it could not show', async () => {
    const server = await open()
    await press(EDIT)
    type(inSheet(), 'My text')
    server.db.notes = [NEWER]
    server.answerWith((request) => {
      if (request === CHANGE) return conflict()
      return request === 'GET /api/cars/1/notes' ? new TypeError('Failed to fetch') : undefined
    })
    await press('Save', dialog())
    expect(alertOf(dialog())).toContain('Could not reach the server')
    expect(inSheet().value).toBe('My text')

    await press('Save', dialog())
    expect(server.bodyOf(CHANGE)?.updated_at).toBe(KEYS.updated_at)
  })

  it.each([
    ['not found', () => jsonResponse(404, { detail: 'Not found' })],
    ['a conflict, and gone right after', conflict],
  ])('offers to add the text as a new note when it was deleted meanwhile: %s', async (_, answer) => {
    const server = await open()
    await press(EDIT)
    type(inSheet(), 'My text')
    server.db.notes = []
    server.answerWith((request) => (request === CHANGE ? answer() : undefined))
    await press('Save', dialog())
    expect(alertOf(dialog())).toContain('This note was deleted meanwhile.')
    expect(inSheet().value).toBe('My text')

    await press('Add as a new note', dialog())
    expect(server.bodyOf(ADD)).toMatchObject({ body: 'My text' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(texts()).toEqual(['My text'])
  })

  it('opens a long text from before whole', async () => {
    const long = 'a'.repeat(9000)
    await open({ notes: [note(31, long)] })
    expect(texts()).toEqual([long])
    await press(EDIT)
    expect(inSheet().value).toBe(long)
    expect(dialog().textContent).toContain('9,000 of at most 4,000 characters')
  })
})

describe('deleting a note', () => {
  it('asks first, with the start of the note', async () => {
    const server = await open({ notes: [note(31, `Two\n\nkeys ${'🚗'.repeat(200)}`)] })
    server.taken()
    await press(DELETE)
    expect(dialog().textContent).toContain(`“Two keys ${'🚗'.repeat(111)}…”`)
    expect(dialog().textContent).toContain('This cannot be undone.')
    expect(server.taken()).toEqual([])

    await press('Cancel', dialog())
    expect(rows()).toHaveLength(1)

    await press(DELETE)
    await press('Delete note', dialog())
    // With the time exactly as it came.
    expect(server.taken()[0]).toBe(
      'DELETE /api/cars/1/notes/31?updated_at=2026-11-20T01%3A30%3A00.123456Z',
    )
    expect(rows()).toEqual([])
    expect(screen.getByText('Deleted the note')).toBeDefined()
    expect(document.activeElement).toBe(within(section()).getByRole('button', { name: 'Add note' }))
  })

  it('asks again with the newer text when it was changed meanwhile', async () => {
    const server = await open()
    await press(DELETE)
    server.db.notes = [NEWER]
    server.answerWith((request) => (request.startsWith('DELETE') ? conflict() : undefined))
    await press('Delete note', dialog())

    expect(alertOf(dialog())).toContain('This note was changed meanwhile.')
    expect(dialog().textContent).toContain('“Three keys and a fob”')

    server.answerWith(null)
    server.taken()
    await press('Delete note', dialog())
    expect(server.taken()[0]).toContain('updated_at=2026-11-21T10%3A00%3A00.654321Z')
    expect(rows()).toEqual([])
  })

  it('is done when it was deleted already, such as by a try without an answer', async () => {
    const server = await open()
    await press(DELETE)
    server.answerWith((request) =>
      request.startsWith('DELETE') ? new TypeError('Failed to fetch') : undefined,
    )
    await press('Delete note', dialog())
    expect(alertOf(dialog())).toContain('Could not reach the server')

    server.answerWith((request) =>
      request.startsWith('DELETE') ? jsonResponse(404, { detail: 'Not found' }) : undefined,
    )
    await press('Delete note', dialog())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rows()).toEqual([])
  })
})

describe('the rest of the car', () => {
  it('has no field for the notes in its form any more', async () => {
    const server = startServer()
    window.history.replaceState(null, '', '/cars/1/edit')
    render(<App />)
    await settle()
    expect(screen.getByLabelText('Damage')).toBeDefined()
    expect(screen.queryByLabelText('Notes')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(server.bodyOf('PATCH /api/cars/1')).toBeDefined()
    })
    expect(server.bodyOf('PATCH /api/cars/1')).not.toHaveProperty('notes')
  })

  it('counts the notes in the question before it is deleted', async () => {
    const server = await open()
    const deletion = { expenses: 0, paperwork_items: 0, offers: 1, files: 0, stage_changes: 2 }
    server.answerWith((request) =>
      request === 'GET /api/cars/1/deletion'
        ? jsonResponse(200, { ...deletion, notes: 3, refusal: null })
        : undefined,
    )
    await choose('More', 'Delete car')
    await settle()
    expect(dialog().textContent).toContain(
      'This also deletes 1 offer, 3 notes and its stage history (2 changes).',
    )
  })
})

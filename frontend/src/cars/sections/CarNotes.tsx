import { useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { CarDetail } from '../../api/cars.ts'
import { ApiError, describeError } from '../../api/client.ts'
import { loadAgain, save, useLoad, type Loaded } from '../../api/data.ts'
import {
  addNote,
  changeNote,
  deleteNote,
  fetchNotes,
  MAX_NOTE_LENGTH,
  type Note,
  type NoteList,
} from '../../api/notes.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Day } from '../../components/Details.tsx'
import { TextAreaField } from '../../components/fields.tsx'
import { focusOn, useTryingAgain } from '../../components/focus.ts'
import { Form, SubmitButton } from '../../components/Form.tsx'
import { useOwnClose } from '../../components/own-sheet.ts'
import { Sheet } from '../../components/Sheet.tsx'
import { ErrorState, LoadingState, SheetForm } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import { formatMoment } from '../../format/date.ts'
import './CarNotes.css'

/**
 * The dated notes of a car, in every stage. Nothing else on the page depends on them. See "Notes" in
 * docs/domain.md.
 */
export function CarNotes({ car }: { car: CarDetail }) {
  // Nothing of one car stays for the next.
  return <Notes key={car.id} carId={car.id} />
}

function Notes({ carId }: { carId: number }) {
  const notes = useLoad(`notes of car ${String(carId)}`, (signal) => fetchNotes(carId, signal))
  const [editing, setEditing] = useState<Note | null>(null)
  const [deleting, setDeleting] = useState<Note | null>(null)
  const adding = useRef<HTMLDivElement>(null)

  return (
    <section className="section" aria-labelledby="notes-title">
      <h2 id="notes-title">Notes</h2>
      <div ref={adding} className="notes-add">
        <AddNote carId={carId} />
      </div>
      <LoadedNotes notes={notes}>
        {({ notes: list, time_zone: timeZone }) =>
          list.length === 0 ? (
            <p className="notes-none">No notes yet.</p>
          ) : (
            // Safari drops the list role when the bullets are hidden, unless it is set.
            <ul className="notes" role="list">
              {list.map((note) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  timeZone={timeZone}
                  onEdit={() => {
                    setEditing(note)
                  }}
                  onDelete={() => {
                    setDeleting(note)
                  }}
                />
              ))}
            </ul>
          )
        }
      </LoadedNotes>
      {editing && (
        <Sheet
          title="Edit note"
          onClose={() => {
            setEditing(null)
          }}
        >
          <SheetForm
            result={notes}
            find={({ notes: list }) => list.find(({ id }) => id === editing.id)}
            gone="This note is not there any more."
          >
            {(note) => (
              <EditNote
                carId={carId}
                note={note}
                onClose={() => {
                  setEditing(null)
                }}
              />
            )}
          </SheetForm>
        </Sheet>
      )}
      {deleting && (
        <DeleteNote
          carId={carId}
          note={deleting}
          onClose={() => {
            setDeleting(null)
          }}
          onDeleted={() => {
            // The row goes, so the focus goes to Add note. Not to the field, which would open the
            // keyboard of a phone.
            flushSync(() => {
              setDeleting(null)
            })
            focusOn(adding.current?.querySelector('button'))
          }}
        />
      )}
    </section>
  )
}

/** The last list stays while it loads again after a save, but never beside an error. */
function LoadedNotes({
  notes,
  children,
}: {
  notes: Loaded<NoteList>
  children: (list: NoteList) => ReactNode
}) {
  const tryingAgain = useTryingAgain(notes)
  if (notes.error !== null) {
    return (
      <ErrorState title="Could not load the notes" message={notes.error} onRetry={notes.reload} />
    )
  }
  return notes.data === undefined || tryingAgain ? <LoadingState /> : children(notes.data)
}

function NoteRow({
  note,
  timeZone,
  onEdit,
  onDelete,
}: {
  note: Note
  timeZone: string
  onEdit: () => void
  onDelete: () => void
}) {
  const time = formatMoment(note.created_at, timeZone)
  const which = <span className="visually-hidden">the note of {time}</span>
  return (
    <li className="car-note">
      <p className="car-note__time">
        <Day>
          <time dateTime={note.created_at}>{time}</time>
        </Day>
        {note.updated_at !== note.created_at && ' · edited'}
      </p>
      <p className="car-note__text">{note.body}</p>
      <div className="car-note__actions">
        <Button variant="quiet" onClick={onEdit}>
          Edit {which}
        </Button>
        <Button variant="quiet" onClick={onDelete}>
          Delete {which}
        </Button>
      </div>
    </li>
  )
}

/** How long the text is once it is saved, in whole characters as the API counts them. */
const lengthOf = (text: string) => Array.from(text.trim()).length

/** Never cuts what is typed or pasted. It says how long it is, and the API refuses too much. */
function NoteField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const length = lengthOf(value)
  const count = (n: number) => n.toLocaleString('en-US')
  return (
    <TextAreaField
      label={label}
      name="body"
      value={value}
      onChange={onChange}
      hint={
        length > MAX_NOTE_LENGTH * 0.9
          ? `${count(length)} of at most ${count(MAX_NOTE_LENGTH)} characters`
          : undefined
      }
    />
  )
}

/** Whether the API refused it. Otherwise nobody knows if it was saved. */
const isRefused = (error: unknown) => error instanceof ApiError && error.status < 500
const hasStatus = (error: unknown, status: number) =>
  error instanceof ApiError && error.status === status

/**
 * Adds a note. The key stays the same until the API has said that it is saved, so trying again after
 * no answer never adds it twice.
 */
function useAddNote(carId: number) {
  const key = useRef(crypto.randomUUID())
  return async (text: string) => {
    try {
      await save(() => addNote(carId, key.current, text))
      key.current = crypto.randomUUID()
    } catch (error) {
      if (hasStatus(error, 409)) {
        // Added by a try without an answer, and the text was changed since.
        key.current = crypto.randomUUID()
        loadAgain()
        throw new Error(
          'The text from before was added after all, and is in the list. Add this one too, or edit that one.',
          { cause: error },
        )
      }
      if (isRefused(error)) throw error
      throw new Error(`${describeError(error)} You can add it again: it is never added twice.`, {
        cause: error,
      })
    }
  }
}

function AddNote({ carId }: { carId: number }) {
  const showToast = useToast()
  const add = useAddNote(carId)
  const [text, setText] = useState('')

  async function submit() {
    await add(text)
    // What was typed while it was being saved stays.
    setText((now) => (now === text ? '' : now))
    showToast('Added the note')
  }

  return (
    <Form onSubmit={submit}>
      <NoteField label="New note" value={text} onChange={setText} />
      <SubmitButton variant="secondary">Add note</SubmitButton>
    </Form>
  )
}

/** The note as it is now, or undefined when it was deleted. */
async function latest(carId: number, { id }: Note): Promise<Note | undefined> {
  const { notes } = await fetchNotes(carId, new AbortController().signal)
  // The list behind is not up to date either.
  loadAgain()
  return notes.find((note) => note.id === id)
}

function EditNote({ carId, note, onClose }: { carId: number; note: Note; onClose: () => void }) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const add = useAddNote(carId)
  const [text, setText] = useState(note.body)
  // The note that saving replaces: the last one that was shown here.
  const [replaces, setReplaces] = useState<Note | null>(note)
  const [newer, setNewer] = useState<string | null>(null)
  const field = useRef<HTMLDivElement>(null)

  function isGone(cause: unknown): never {
    setReplaces(null)
    setNewer(null)
    throw new Error('This note was deleted meanwhile. You can add your text as a new note.', { cause })
  }

  async function submit() {
    if (replaces === null) {
      await add(text)
      close()
      showToast('Added the note')
      return
    }
    try {
      await save(() => changeNote(carId, replaces, text))
    } catch (error) {
      if (hasStatus(error, 404)) {
        loadAgain()
        isGone(error)
      }
      if (!hasStatus(error, 409)) throw error
      const now = await latest(carId, replaces)
      if (now === undefined) isGone(error)
      setReplaces(now)
      setNewer(now.body)
      throw new Error(
        'This note was changed meanwhile. The newer text is below. Saving again replaces it with yours.',
        { cause: error },
      )
    }
    close()
    showToast('Saved the note')
  }

  return (
    <Form onSubmit={submit}>
      <div ref={field}>
        <NoteField label="Note" value={text} onChange={setText} />
      </div>
      {newer !== null && (
        <section className="note-newer" aria-label="Newer text">
          <h3>Newer text</h3>
          <p className="car-note__text">{newer}</p>
          <Button
            variant="secondary"
            onClick={() => {
              // This button goes now.
              flushSync(() => {
                setText(newer)
                setNewer(null)
              })
              focusOn(field.current?.querySelector('textarea'))
            }}
          >
            Use the newer text
          </Button>
        </section>
      )}
      <SubmitButton>{replaces === null ? 'Add as a new note' : 'Save'}</SubmitButton>
    </Form>
  )
}

const START_LENGTH = 120

/** The start of the text on one line, never cut in the middle of a character. */
function startOf(text: string): string {
  const characters = Array.from(text.trim().replace(/\s+/g, ' '))
  if (characters.length <= START_LENGTH) return characters.join('')
  return `${characters.slice(0, START_LENGTH).join('').trimEnd()}…`
}

/** Asks first, because there is no Undo. */
function DeleteNote({
  carId,
  note,
  onClose,
  onDeleted,
}: {
  carId: number
  note: Note
  onClose: () => void
  onDeleted: () => void
}) {
  const showToast = useToast()
  const deleted = useOwnClose(onDeleted)
  // What is asked about, and all that is ever deleted.
  const [shown, setShown] = useState(note)

  async function remove() {
    try {
      await save(() => deleteNote(carId, shown))
    } catch (error) {
      if (hasStatus(error, 409)) {
        const now = await latest(carId, shown)
        if (now !== undefined) {
          setShown(now)
          throw new Error('This note was changed meanwhile. Above is how it starts now.', {
            cause: error,
          })
        }
      } else if (hasStatus(error, 404)) {
        // Deleted already, such as by a try without an answer.
        loadAgain()
      } else {
        throw error
      }
    }
    deleted()
    showToast('Deleted the note')
  }

  return (
    <ConfirmDialog
      title="Delete this note?"
      confirmLabel="Delete note"
      danger
      onCancel={onClose}
      onConfirm={remove}
    >
      <p className="note-start">“{startOf(shown.body)}”</p>
      <p>This cannot be undone.</p>
    </ConfirmDialog>
  )
}

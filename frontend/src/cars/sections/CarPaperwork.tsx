import { Fragment, useCallback, useContext, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CarDetail } from '../../api/cars.ts'
import { ApiError, describeError } from '../../api/client.ts'
import { save, useLoad } from '../../api/data.ts'
import {
  addOwnItem,
  deleteOwnItem,
  fetchPaperwork,
  inputOf,
  saveEntry,
  type ItemInput,
  type PaperworkEntry,
  type PaperworkState,
} from '../../api/paperwork.ts'
import { Button } from '../../components/Button.tsx'
import { FieldNotes } from '../../components/Field.tsx'
import { DateField, TextAreaField, TextField } from '../../components/fields.tsx'
import { Form } from '../../components/Form.tsx'
import { FormContext, useField } from '../../components/form-context.ts'
import { useOwnClose } from '../../components/own-sheet.ts'
import { Sheet } from '../../components/Sheet.tsx'
import { ErrorState, LoadingState, SheetForm } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import {
  CHECKED_NOTE,
  NOT_BELONGING,
  WHY,
  missingSentence,
  nameOf,
  stateWords,
} from '../../domain/paperwork.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { today } from '../../format/date.ts'
import './CarPaperwork.css'

/**
 * The paperwork checklist of a bought car: what is ticked off here and what is not. Facts only,
 * never a verdict, and nothing else on the page depends on it. See "Paperwork" in docs/domain.md.
 */
export function CarPaperwork({ car }: { car: CarDetail }) {
  // A car in bidding or lost has no checklist, so nothing is asked.
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return <Checklist carId={car.id} />
}

/** An item of the checklist by its key, an own item by its id. */
const keyOf = (entry: PaperworkEntry) => entry.item ?? `own-${String(entry.id)}`
/** The guard of an own item that is being added. */
const NEW = 'new'

type Run = (
  key: string,
  send: () => Promise<unknown>,
  options?: { whileReloading?: boolean },
) => Promise<boolean>

/**
 * One save per item at a time, since two at the same moment can answer the second with an error.
 * Done, the sheet and Undo share it. Different items do not wait for each other.
 *
 * An item is busy from the start of its save until the list loaded after it is on screen, so its
 * sheet always starts from what is saved, never from the list before the save.
 */
function useSaves() {
  // Set at once, so a second press in the same moment is also refused.
  const sending = useRef(new Set<string>())
  // Saved, or maybe saved, and waiting for a list loaded after it: by the number of the save.
  const reloading = useRef(new Map<string, number>())
  const saves = useRef(0)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const show = useCallback(() => {
    setBusy(new Set([...sending.current, ...reloading.current.keys()]))
  }, [])

  /**
   * Sends and loads everything again, or sends nothing and returns false while the item is busy.
   * With whileReloading, it only waits for a request still on its way.
   */
  const run = useCallback<Run>(
    async (key, send, { whileReloading = false } = {}) => {
      if (sending.current.has(key)) return false
      if (!whileReloading && reloading.current.has(key)) return false
      sending.current.add(key)
      show()
      try {
        // The list on screen comes from loading it again, never from this answer. The item waits
        // for that load, which starts after this.
        await save(async () => {
          try {
            const answer = await send()
            reloading.current.set(key, ++saves.current)
            return answer
          } catch (error) {
            // Without an answer the change may still be saved, and everything loads again.
            if (!(error instanceof ApiError)) reloading.current.set(key, ++saves.current)
            throw error
          }
        })
        return true
      } finally {
        sending.current.delete(key)
        show()
      }
    },
    [show],
  )

  /**
   * Loads the list. The items saved before the load started are free again with its answer, in
   * the same render as the new list, or with its error. A load replaced by a newer one frees none,
   * and neither does one that started before the item's last save, even if it answers first.
   */
  const load = useCallback(
    async <T,>(signal: AbortSignal, fetch: () => Promise<T>): Promise<T> => {
      const started = saves.current
      try {
        return await fetch()
      } finally {
        const done = [...reloading.current].filter(([, save]) => save <= started)
        if (!signal.aborted && done.length > 0) {
          for (const [key] of done) reloading.current.delete(key)
          show()
        }
      }
    },
    [show],
  )

  return { busy, run, load }
}

/**
 * Undo puts back what was there before, not what the screen shows, so it only waits for a request
 * still on its way. Pressed then, it sends nothing, and the toast says so.
 */
async function undoWith(run: Run, key: string, send: () => Promise<unknown>) {
  if (!(await run(key, send, { whileReloading: true }))) {
    throw new Error('The item is still being saved.')
  }
}

function Checklist({ carId }: { carId: number }) {
  const { busy, run, load } = useSaves()
  const paperwork = useLoad(`paperwork of car ${String(carId)}`, (signal) =>
    load(signal, () => fetchPaperwork(carId, signal)),
  )
  const showToast = useToast()
  const ids = useId()
  const rowId = (entry: PaperworkEntry) => `${ids}-${keyOf(entry)}`
  const addId = `${ids}-add`
  // The item whose sheet is open, or 'new', with the id of what opened it.
  const [open, setOpen] = useState<{ entry: PaperworkEntry | 'new'; opener: string } | null>(
    null,
  )

  /** Close the sheet, then put the focus on what opened it, or on another control. */
  function close(focus = open?.opener) {
    flushSync(() => {
      setOpen(null)
    })
    if (focus !== undefined) document.getElementById(focus)?.focus()
  }

  const openKey = open === null || open.entry === NEW ? NEW : keyOf(open.entry)
  const formProps = {
    carId,
    run,
    onClose: () => {
      close()
    },
    onDeleted: () => {
      close(addId)
    },
  }

  async function tickOff(entry: PaperworkEntry) {
    const key = keyOf(entry)
    const name = nameOf(entry)
    const before = inputOf(entry)
    let sent: boolean
    try {
      // The date is left out, so the API picks today. The note is sent, or it is lost.
      sent = await run(key, () => saveEntry(carId, entry, { state: 'done', note: entry.note }))
    } catch (error) {
      showToast(`Could not tick off “${name}”. ${describeError(error)}`)
      return
    }
    if (!sent) return
    // The Done button goes away, so the focus goes to the row.
    document.getElementById(rowId(entry))?.focus()
    showToast(`Ticked off “${name}”`, {
      onUndo: () => undoWith(run, key, () => saveEntry(carId, entry, before)),
    })
  }

  // The last rows stay while the list loads again after a save, until the new ones are there.
  // When it fails, only the error shows, while an open sheet stays as it is.
  const list = paperwork.data
  return (
    <section className="section" aria-labelledby="paperwork-title">
      <h2 id="paperwork-title">Paperwork</h2>
      {paperwork.error !== null ? (
        <ErrorState
          title="Could not load the paperwork"
          message={paperwork.error}
          onRetry={paperwork.reload}
        />
      ) : list === undefined ? (
        <LoadingState />
      ) : (
        <>
          <p className="paperwork-count">{missingSentence(list.missing)}</p>
          <ul className="paperwork-rows" role="list">
            {list.items.map((entry) => (
              <ItemRow
                key={keyOf(entry)}
                id={rowId(entry)}
                entry={entry}
                busy={busy.has(keyOf(entry))}
                onOpen={() => {
                  // Not while it saves: the sheet would start from the list before the save.
                  if (busy.has(keyOf(entry))) return
                  setOpen({ entry, opener: rowId(entry) })
                }}
                onDone={() => void tickOff(entry)}
              />
            ))}
          </ul>
          <Button
            id={addId}
            variant="secondary"
            icon="plus"
            onClick={() => {
              setOpen({ entry: NEW, opener: addId })
            }}
          >
            Add an item
          </Button>
        </>
      )}
      <span className="visually-hidden" aria-live="polite">
        {busy.size > 0 ? 'Saving…' : ''}
      </span>
      {open && (
        <Sheet
          title={open.entry === NEW ? 'Add an item' : nameOf(open.entry)}
          onClose={() => {
            close()
          }}
        >
          {open.entry === NEW ? (
            <ItemForm entry={null} busy={busy.has(NEW)} {...formProps} />
          ) : (
            <SheetForm
              result={paperwork}
              find={({ items }) => items.find((entry) => keyOf(entry) === openKey)}
              gone="This item is not there any more."
              // An item waits for its own save above, and not for the save of another one.
              duringSaves
            >
              {(entry) => (
                <ItemForm entry={entry} busy={busy.has(keyOf(entry))} {...formProps} />
              )}
            </SheetForm>
          )}
        </Sheet>
      )}
    </section>
  )
}

/** The name with its state in words under it, and Done on the right while it is not ticked off. */
function ItemRow({
  id,
  entry,
  busy,
  onOpen,
  onDone,
}: {
  id: string
  entry: PaperworkEntry
  busy: boolean
  onOpen: () => void
  onDone: () => void
}) {
  const name = nameOf(entry)
  return (
    <li className="paperwork-row">
      <button
        type="button"
        id={id}
        className="paperwork-row__open"
        aria-disabled={busy}
        onClick={onOpen}
      >
        <span className="paperwork-row__name">{name}</span>
        <span className="paperwork-row__state">{stateWords(entry)}</span>
        {!entry.belongs && <span className="paperwork-row__state">{NOT_BELONGING}</span>}
        {entry.note !== null && <span className="paperwork-row__note">{entry.note}</span>}
      </button>
      {entry.state === 'missing' && entry.belongs && (
        // Never disabled, so it keeps the focus while it saves. A second press sends nothing.
        <Button variant="secondary" aria-disabled={busy} onClick={onDone}>
          Done<span className="visually-hidden">, {name}</span>
        </Button>
      )}
    </li>
  )
}

/** What is typed. Text stays as typed: the API trims it and a blank note means none. */
interface Draft {
  name: string
  state: PaperworkState
  date: string | null
  note: string
}

const STATES: readonly { value: PaperworkState; label: string }[] = [
  { value: 'missing', label: 'Not ticked off' },
  { value: 'done', label: 'Done' },
  { value: 'not_needed', label: 'Not needed' },
]

/** Change an item, or add or delete an own one. */
function ItemForm({
  carId,
  entry,
  busy,
  run,
  onClose,
  onDeleted,
}: {
  carId: number
  /** Null to add an own item. */
  entry: PaperworkEntry | null
  busy: boolean
  run: Run
  onClose: () => void
  onDeleted: () => void
}) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const deleted = useOwnClose(onDeleted)
  const own = entry === null || entry.item === null
  const [draft, setDraft] = useState<Draft>({
    name: entry?.name ?? '',
    state: entry?.state ?? 'missing',
    date: entry?.date ?? null,
    note: entry?.note ?? '',
  })
  const set = <K extends keyof Draft>(field: K) => (value: Draft[K]) => {
    setDraft((previous) => ({ ...previous, [field]: value }))
  }

  async function submit() {
    const input: ItemInput = {
      state: draft.state,
      date: draft.state === 'done' ? draft.date : null,
      note: draft.note,
    }
    const sent = await run(entry === null ? NEW : keyOf(entry), () =>
      entry === null
        ? addOwnItem(carId, { ...input, name: draft.name })
        : saveEntry(carId, entry, input, draft.name),
    )
    if (!sent) return
    close()
    const name = own ? draft.name.trim() : nameOf(entry)
    showToast(entry === null ? `Added “${name}”` : `Saved “${name}”`)
  }

  return (
    <>
      {entry !== null && !entry.belongs && <p>{NOT_BELONGING}.</p>}
      {entry?.item && <Why item={entry.item} />}
      <Form onSubmit={submit}>
        {own && (
          <TextField
            label="Name"
            name="name"
            value={draft.name}
            onChange={set('name')}
            maxLength={100}
            autoCapitalize="sentences"
            required
          />
        )}
        <StateField
          value={draft.state}
          onChange={(state) => {
            setDraft((previous) => ({
              ...previous,
              state,
              date: state === 'done' ? (previous.date ?? today()) : previous.date,
            }))
          }}
        />
        {draft.state === 'done' && (
          <DateField
            label="Done on"
            name="date"
            value={draft.date}
            onChange={set('date')}
            max={today()}
            required
          />
        )}
        <TextAreaField label="Note" name="note" value={draft.note} onChange={set('note')} />
        {/* Never disabled, so it keeps the focus while it saves. A second press sends nothing. */}
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </Form>
      {entry?.item === null && entry.id !== null && (
        <DeleteItem
          id={entry.id}
          entry={entry}
          carId={carId}
          busy={busy}
          run={run}
          onDeleted={deleted}
        />
      )}
    </>
  )
}

/** Why the item is on the list, where that comes from, and that it is information only. */
function Why({ item }: { item: NonNullable<PaperworkEntry['item']> }) {
  const { text, sources } = WHY[item]
  return (
    <div className="paperwork-why">
      <p>{text}</p>
      {sources.length > 0 && (
        <p>
          {sources.map((source, i) => (
            <Fragment key={source.href + source.label}>
              {i > 0 && ', '}
              <a href={source.href} target="_blank" rel="noopener noreferrer">
                {source.label}
              </a>
            </Fragment>
          ))}
        </p>
      )}
      <p className="paperwork-why__checked">{CHECKED_NOTE}</p>
    </div>
  )
}

/** The three states as choices, each in words. */
function StateField({
  value,
  onChange,
}: {
  value: PaperworkState
  onChange: (value: PaperworkState) => void
}) {
  const { frame, input } = useField('state', undefined)
  const { errors } = useContext(FormContext)
  return (
    <fieldset className="field paperwork-state" aria-describedby={input['aria-describedby']}>
      <legend>Status</legend>
      {STATES.map((choice) => (
        <label key={choice.value} className="field__checkbox">
          <input
            type="radio"
            name="state"
            value={choice.value}
            checked={value === choice.value}
            aria-invalid={Object.hasOwn(errors, 'state')}
            onChange={() => {
              onChange(choice.value)
            }}
          />
          {choice.label}
        </label>
      ))}
      <FieldNotes frame={frame} />
    </fieldset>
  )
}

/** Deletes right away, with Undo in the toast instead of a question first. */
function DeleteItem({
  id,
  entry,
  carId,
  busy,
  run,
  onDeleted,
}: {
  id: number
  entry: PaperworkEntry
  carId: number
  busy: boolean
  run: Run
  onDeleted: () => void
}) {
  const showToast = useToast()
  const [error, setError] = useState<string | null>(null)
  const key = keyOf(entry)

  async function remove() {
    setError(null)
    let sent: boolean
    try {
      sent = await run(key, () => deleteOwnItem(id))
    } catch (caught) {
      setError(describeError(caught))
      return
    }
    if (!sent) return
    onDeleted()
    const name = nameOf(entry)
    // Added again with everything it had, at the end of the list.
    showToast(`Deleted “${name}”`, {
      onUndo: () => undoWith(run, key, () => addOwnItem(carId, { ...inputOf(entry), name })),
    })
  }

  return (
    <>
      {error !== null && <ErrorState title="Not deleted" message={error} />}
      <Button variant="danger" aria-disabled={busy} onClick={() => void remove()}>
        Delete item
      </Button>
    </>
  )
}

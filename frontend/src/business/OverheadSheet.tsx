import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { describeError } from '../api/client.ts'
import { save, type Loaded } from '../api/data.ts'
import {
  changeOverheadAmount,
  createOverhead,
  deleteOverhead,
  deleteOverheadAmountChange,
  inputOf,
  updateOverhead,
  type Overhead,
  type OverheadInput,
} from '../api/overhead.ts'
import { Button } from '../components/Button.tsx'
import { Day } from '../components/Details.tsx'
import { Icon } from '../components/Icon.tsx'
import { DateField, MoneyField, SelectField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { List, ListRow } from '../components/List.tsx'
import { useOwnClose } from '../components/own-sheet.ts'
import { Sheet } from '../components/Sheet.tsx'
import { ErrorState, SheetForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import {
  OVERHEAD_CATEGORIES,
  overheadName,
  REPEATS,
  type OverheadCategory,
  type Repeat,
} from '../domain/overhead.ts'
import { formatDate, today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'

const categoryOptions = (Object.keys(OVERHEAD_CATEGORIES) as OverheadCategory[]).map((value) => ({
  value,
  label: OVERHEAD_CATEGORIES[value],
}))

type RepeatChoice = Repeat | 'once'

const repeatOptions: readonly { value: RepeatChoice; label: string }[] = [
  { value: 'once', label: 'Once' },
  ...(Object.keys(REPEATS) as Repeat[]).map((value) => ({ value, label: REPEATS[value] })),
]

/** Add an overhead cost, or edit or delete one. */
export function OverheadSheet({
  edit,
  onClose,
}: {
  /** The cost to edit, and the list it is in. Without it, the sheet adds one. */
  edit?: { id: number; all: Loaded<Overhead[]> }
  onClose: () => void
}) {
  return (
    <Sheet title={edit ? 'Edit overhead' : 'Add overhead'} onClose={onClose}>
      {edit ? (
        <SheetForm
          result={edit.all}
          find={(all) => all.find(({ id }) => id === edit.id)}
          gone="This cost is not there any more."
        >
          {(overhead) => <OverheadForm overhead={overhead} onClose={onClose} />}
        </SheetForm>
      ) : (
        <OverheadForm onClose={onClose} />
      )}
    </Sheet>
  )
}

function OverheadForm({ overhead, onClose }: { overhead?: Overhead; onClose: () => void }) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const [draft, setDraft] = useState<OverheadInput>(
    overhead
      ? inputOf(overhead)
      : {
          date: today(),
          category: null,
          description: '',
          vendor: '',
          amount_cents: null,
          repeat: null,
          end_date: null,
        },
  )
  const set =
    <K extends keyof OverheadInput>(field: K) =>
    (value: OverheadInput[K]) => {
      setDraft((previous) => ({ ...previous, [field]: value }))
    }
  // The amount of a saved repeating cost changes from a date on, below, so the past keeps its own.
  const repeatingAmounts = overhead?.repeat != null
  // Another repeat or first date moves or takes away payments that were already made.
  const changesPast =
    overhead?.repeat != null && (draft.repeat !== overhead.repeat || draft.date !== overhead.date)

  async function submit() {
    const fields = {
      date: draft.date,
      category: draft.category,
      description: draft.description,
      vendor: draft.vendor,
      repeat: draft.repeat,
      end_date: draft.end_date,
    }
    if (overhead) {
      await save(() =>
        updateOverhead(
          overhead.id,
          repeatingAmounts ? fields : { ...fields, amount_cents: draft.amount_cents },
        ),
      )
      close()
      showToast('Saved the overhead')
      return
    }
    await save(() => createOverhead({ ...fields, amount_cents: draft.amount_cents }))
    close()
    showToast(`Added ${formatMoney(draft.amount_cents ?? 0)} of overhead`)
  }

  return (
    <>
      <Form onSubmit={submit}>
        {!repeatingAmounts && (
          <MoneyField
            label="Amount"
            name="amount_cents"
            value={draft.amount_cents}
            onChange={set('amount_cents')}
            autoFocus={!overhead}
            required
          />
        )}
        <SelectField
          label="Category"
          name="category"
          value={draft.category}
          onChange={set('category')}
          options={categoryOptions}
          required
        />
        <TextField
          label="Description"
          name="description"
          value={draft.description}
          onChange={set('description')}
          autoCapitalize="sentences"
        />
        <TextField
          label="Vendor"
          name="vendor"
          value={draft.vendor}
          onChange={set('vendor')}
          autoCapitalize="words"
        />
        <DateField
          label={draft.repeat ? 'First date' : 'Date'}
          name="date"
          value={draft.date}
          onChange={set('date')}
          required
        />
        <SelectField
          label="Repeats"
          name="repeat"
          value={draft.repeat ?? 'once'}
          onChange={(choice) => {
            setDraft((previous) => ({
              ...previous,
              repeat: choice === 'once' || choice === null ? null : choice,
              end_date: choice === 'once' ? null : previous.end_date,
            }))
          }}
          options={repeatOptions}
          required
        />
        {draft.repeat && (
          <DateField
            label="End date"
            name="end_date"
            hint="The last day it can be paid on. Leave it empty while it goes on."
            value={draft.end_date}
            onChange={set('end_date')}
            min={draft.date ?? undefined}
          />
        )}
        {changesPast && (
          <p className="sheet-warning" role="alert">
            <Icon name="warning" />
            This changes its past payments too, not only the ones to come. To stop paying it, keep
            it repeating and set an end date instead.
          </p>
        )}
        <SubmitButton>{changesPast ? 'Save and change past payments' : 'Save'}</SubmitButton>
      </Form>
      {overhead?.repeat != null && <AmountChanges overhead={overhead} />}
      {overhead && <DeleteOverhead overhead={overhead} onDeleted={close} />}
    </>
  )
}

/** The amounts of a repeating cost over time, and a new one from a date on. */
function AmountChanges({ overhead }: { overhead: Overhead }) {
  const [amount, setAmount] = useState<number | null>(null)
  const [from, setFrom] = useState<string | null>(today())
  // The sheet keeps the overhead it opened with, so follow the changes made here.
  const [current, setCurrent] = useState(overhead)
  const [error, setError] = useState<string | null>(null)
  // The sheet covers the toast, so what happened is said here.
  const [done, setDone] = useState('')
  // Set at once, so a second press in the same moment sends nothing.
  const busy = useRef(false)
  const [removing, setRemoving] = useState(false)
  const section = useRef<HTMLElement>(null)

  async function remove(index: number, changeId: number) {
    if (busy.current) return
    busy.current = true
    setRemoving(true)
    setError(null)
    try {
      const changed = await save(() => deleteOverheadAmountChange(overhead.id, changeId))
      flushSync(() => {
        setCurrent(changed)
        setDone('Removed the amount change.')
      })
      // The keyboard goes on from the Remove now in its place, or the one before it, or else the
      // heading, instead of starting again at the top of the page.
      const removes = section.current?.querySelectorAll<HTMLElement>('.list button') ?? []
      const heading = section.current?.querySelector<HTMLElement>('h3')
      ;(removes[index] ?? removes[index - 1] ?? heading)?.focus()
    } catch (caught) {
      setError(describeError(caught))
    } finally {
      busy.current = false
      setRemoving(false)
    }
  }

  return (
    <section ref={section} className="section" aria-labelledby="amounts-title">
      <h3 id="amounts-title" className="sheet-heading" tabIndex={-1}>
        Amounts
      </h3>
      <List>
        <ListRow
          title={formatMoney(current.amount_cents)}
          subtitle={
            <>
              From <Day>{formatDate(current.date)}</Day>, the first amount
            </>
          }
        />
        {current.amount_changes.map((change, index) => (
          <ListRow
            key={change.id}
            title={formatMoney(change.amount_cents)}
            subtitle={
              <>
                From <Day>{formatDate(change.starts_on)}</Day>
              </>
            }
            value={
              // Never disabled, so it keeps the focus while it waits.
              <Button
                variant="quiet"
                aria-disabled={removing}
                onClick={() => void remove(index, change.id)}
                aria-label={`Remove the change from ${formatDate(change.starts_on)}`}
              >
                Remove
              </Button>
            }
          />
        ))}
      </List>
      <p className="sheet-done" role="status">
        {done}
      </p>
      {error !== null && <ErrorState title="Not removed" message={error} />}
      <Form
        onSubmit={async () => {
          setCurrent(
            await save(() =>
              changeOverheadAmount(overhead.id, { starts_on: from, amount_cents: amount }),
            ),
          )
          setAmount(null)
          setDone('Changed the amount. The payments before it keep theirs.')
        }}
      >
        <MoneyField
          label="New amount"
          name="amount_cents"
          value={amount}
          onChange={setAmount}
          required
        />
        <DateField
          label="From"
          name="starts_on"
          hint="Payments before this date keep the amount they had."
          value={from}
          onChange={setFrom}
          required
        />
        <SubmitButton variant="secondary">Change the amount</SubmitButton>
      </Form>
    </section>
  )
}

/** Deletes right away, with Undo in the toast instead of a question first. */
function DeleteOverhead({ overhead, onDeleted }: { overhead: Overhead; onDeleted: () => void }) {
  const showToast = useToast()
  // Set at once, so a second press in the same moment sends nothing.
  const busy = useRef(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    if (busy.current) return
    busy.current = true
    setDeleting(true)
    setError(null)
    let deleted: Overhead
    try {
      // What the API deleted, with any amount change made since the sheet opened.
      deleted = await save(() => deleteOverhead(overhead.id))
    } catch (caught) {
      setError(describeError(caught))
      busy.current = false
      setDeleting(false)
      return
    }
    onDeleted()
    showToast(`Deleted ${overheadName(deleted)}`, {
      onUndo: async () => {
        await save(() => createOverhead(inputOf(deleted)))
      },
    })
  }

  return (
    <>
      {error !== null && <ErrorState title="Not deleted" message={error} />}
      {overhead.repeat !== null && (
        <p className="sheet-note">
          Deleting it takes away every payment, past ones too. To stop it, set an end date.
        </p>
      )}
      {/* Never disabled, so it keeps the focus when deleting fails. */}
      <Button variant="danger" aria-disabled={deleting} onClick={() => void remove()}>
        Delete overhead
      </Button>
    </>
  )
}

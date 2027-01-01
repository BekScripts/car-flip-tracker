import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError, describeError } from '../api/client.ts'
import { loadAgain, save, useLoad, type Loaded } from '../api/data.ts'
import {
  createExpense,
  deleteExpense,
  fetchSuggestions,
  inputOf,
  updateExpense,
  type Expense,
  type ExpenseInput,
  type ExpenseList,
} from '../api/expenses.ts'
import type { SavedFile } from '../api/files.ts'
import { Button } from '../components/Button.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { CheckboxField, DateField, MoneyField, SelectField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { useOwnClose, useStillShown } from '../components/own-sheet.ts'
import { Sheet } from '../components/Sheet.tsx'
import { ErrorState, SheetForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../domain/expenses.ts'
import {
  forgetList,
  forgetPlaces,
  holdBack,
  isActive,
  savedMeanwhile,
  sendTo,
  tellFailed,
  useUploads,
  useWatching,
  type Place,
} from '../files/uploads.ts'
import { today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { countReceipts, receiptsAddress, receiptsOf } from './receiptPlace.ts'
import { EarlierReceipts, Receipts } from './Receipts.tsx'

const categoryOptions = (Object.keys(EXPENSE_CATEGORIES) as ExpenseCategory[]).map((value) => ({
  value,
  label: EXPENSE_CATEGORIES[value],
}))

/** What is typed. Text stays as typed: the API trims it and blank means none. */
interface Draft extends Omit<ExpenseInput, 'description' | 'vendor'> {
  description: string
  vendor: string
}

const emptyDraft = (date: string | null, vendor: string): Draft => ({
  date,
  category: null,
  description: '',
  vendor,
  amount_cents: null,
  is_refund: false,
})

function draftOf(expense: Expense): Draft {
  return { ...inputOf(expense), description: expense.description ?? '', vendor: expense.vendor ?? '' }
}

/** "$45.00 for parts" or "a $45.00 refund for parts". */
function describe({ amount_cents: cents, category, is_refund: refund }: Draft): string {
  const money = formatMoney(cents ?? 0)
  const what = category === null ? '' : ` for ${EXPENSE_CATEGORIES[category].toLowerCase()}`
  return `${refund ? `a ${money} refund` : money}${what}`
}

interface ExpenseSheetProps {
  carId: number
  expenses: Loaded<ExpenseList>
  /** The id of the expense to edit. Without it, the sheet adds one. */
  edit?: number
  onClose: () => void
  /** Closes the sheet once the expense is deleted. Its row goes, so the focus needs a new place. */
  onDeleted: () => void
}

/** Add an expense or refund, or edit or delete one. */
export function ExpenseSheet({ carId, expenses, edit, onClose, onDeleted }: ExpenseSheetProps) {
  // As it is now, also after the form has started from something older.
  const canAdd = expenses.data?.can_add_files === true
  const filesOf = (id: number) => expenses.data?.expenses.find((each) => each.id === id)?.files
  return (
    <Sheet title={edit === undefined ? 'Add expense' : 'Edit expense'} onClose={onClose}>
      {edit === undefined ? (
        <AddExpenses carId={carId} canAdd={canAdd} filesOf={filesOf} onClose={onClose} />
      ) : (
        <SheetForm
          result={expenses}
          find={(list) => list.expenses.find(({ id }) => id === edit)}
          gone="This expense is not there any more."
        >
          {(expense) => (
            <EditExpense
              carId={carId}
              expense={expense}
              files={filesOf(expense.id) ?? expense.files}
              canAdd={canAdd}
              onClose={onClose}
              onDeleted={onDeleted}
            />
          )}
        </SheetForm>
      )}
    </Sheet>
  )
}

function EditExpense({
  carId,
  expense,
  files,
  canAdd,
  onClose,
  onDeleted,
}: {
  carId: number
  expense: Expense
  files: readonly SavedFile[]
  canAdd: boolean
  onClose: () => void
  onDeleted: () => void
}) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const deleted = useOwnClose(onDeleted)
  const start = draftOf(expense)
  const place = receiptsOf(expense, describe(start))
  useWatching(place.address)

  async function submit(draft: Draft) {
    await save(() => updateExpense(expense.id, draft))
    close()
    showToast('Saved the expense')
  }

  return (
    <>
      <ExpenseForm start={start} adding={false} onSubmit={submit}>
        <Receipts list={place.address} place={place} files={files} canAdd={canAdd} />
      </ExpenseForm>
      <DeleteExpense carId={carId} expense={expense} files={files} onDeleted={deleted} />
    </>
  )
}

/**
 * The form for one expense after the other. The receipts are sent once their expense is saved. From
 * then on its form is gone, so nothing here can add it a second time.
 */
function AddExpenses({
  carId,
  canAdd,
  filesOf,
  onClose,
}: {
  carId: number
  canAdd: boolean
  filesOf: (id: number) => readonly SavedFile[] | undefined
  onClose: () => void
}) {
  const showToast = useToast()
  const stillShown = useStillShown()
  const close = useOwnClose(onClose)
  // "Save and add another" starts a new form, which keeps the date and vendor.
  const [round, setRound] = useState(() => ({
    draft: emptyDraft(today(), ''),
    added: null as string | null,
    /** The receipts chosen in this form. */
    list: crypto.randomUUID(),
  }))
  // The expense whose receipts are being sent, in place of its form.
  const [done, setDone] = useState<{ expense: Expense; place: Place } | null>(null)
  // Everything added here with receipts.
  const [places, setPlaces] = useState<Place[]>([])

  // Closed without saving, the chosen files go too. While it saves, they wait for the answer.
  const saving = useRef(false)
  const { list } = round
  useEffect(
    () => () => {
      if (!saving.current) forgetList(list)
    },
    [list],
  )

  async function submit(draft: Draft, another: boolean) {
    const name = describe(draft)
    saving.current = true
    let expense: Expense
    try {
      expense = await save(() => createExpense(carId, draft))
    } catch (error) {
      if (!stillShown() && forgetList(list) > 0) {
        showToast(`Could not add ${name} and its receipts. ${describeError(error)}`, { stays: true })
      }
      throw error
    } finally {
      saving.current = false
    }
    const place = receiptsOf(expense, name)
    const withReceipts = sendTo(list, place) > 0
    // All of them are too large: nothing is sent, so nothing tells how that ended.
    if (!stillShown()) tellFailed(place.address)
    if (withReceipts) setPlaces((previous) => [...previous, place])
    if (another) {
      setRound({
        draft: emptyDraft(draft.date, draft.vendor),
        added: `Added ${name}.`,
        list: crypto.randomUUID(),
      })
    } else if (withReceipts && stillShown()) {
      setRound((previous) => ({ ...previous, added: `Added ${name}.` }))
      setDone({ expense, place })
    } else {
      close()
      if (!withReceipts) showToast(`Added ${name}`)
    }
  }

  return (
    <>
      {/* Read out after each "Save and add another", since the sheet covers the toast. */}
      <p className="expense-added" role="status">
        {round.added}
      </p>
      {done === null ? (
        <ExpenseForm key={list} start={round.draft} adding onSubmit={submit}>
          <Receipts list={list} place={null} files={[]} canAdd={canAdd} />
        </ExpenseForm>
      ) : (
        <SendingReceipts
          place={done.place}
          files={filesOf(done.expense.id) ?? []}
          places={places}
          onDone={(count) => {
            close()
            showToast(`Added ${done.place.name}${count > 0 ? ` with ${countReceipts(count)}` : ''}`)
          }}
          onClose={onClose}
        />
      )}
      {places.map(({ address }) => (
        <Watched key={address} address={address} />
      ))}
      <EarlierReceipts places={places.filter(({ address }) => address !== done?.place.address)} />
    </>
  )
}

/** One for each expense added here, so that adding the next does not end it for the others. */
function Watched({ address }: { address: string }) {
  useWatching(address, { tellAfter: true })
  return null
}

/** In place of the form once its expense is saved, until its receipts are there too. */
function SendingReceipts({
  place,
  files,
  places,
  onDone,
  onClose,
}: {
  place: Place
  files: readonly SavedFile[]
  /** Everything added in this sheet. It stays open while any of that is on its way or failed. */
  places: readonly Place[]
  onDone: (count: number) => void
  onClose: () => void
}) {
  const { uploads } = useUploads()
  const added = new Set(places.map(({ address }) => address))
  const open = uploads.some(
    (upload) =>
      upload.place !== null &&
      added.has(upload.place.address) &&
      (isActive(upload) || upload.state === 'failed'),
  )
  const here = uploads.filter((upload) => upload.place?.address === place.address)
  const count = files.length + savedMeanwhile(files, here).length

  const told = useRef(false)
  useEffect(() => {
    if (open || told.current) return
    told.current = true
    onDone(count)
  })

  return (
    <>
      <Receipts list={place.address} place={place} files={files} canAdd justAdded />
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
    </>
  )
}

function ExpenseForm({
  start,
  adding,
  onSubmit,
  children,
}: {
  start: Draft
  adding: boolean
  onSubmit: (draft: Draft, another: boolean) => Promise<void>
  /** Under the fields. */
  children: ReactNode
}) {
  const [draft, setDraft] = useState(start)
  const set = <K extends keyof Draft>(field: K) => (value: Draft[K]) => {
    setDraft((previous) => ({ ...previous, [field]: value }))
  }
  // Which submit button was used. Enter uses the first one.
  const another = useRef(false)
  const suggestions = useLoad('expense suggestions', fetchSuggestions)
  const descriptionsId = useId()
  const vendorsId = useId()

  return (
    <Form onSubmit={() => onSubmit(draft, another.current)}>
      <MoneyField
        label="Amount"
        name="amount_cents"
        value={draft.amount_cents}
        onChange={set('amount_cents')}
        autoFocus={adding}
        required
      />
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
        list={descriptionsId}
        autoComplete="off"
        autoCapitalize="sentences"
      />
      <TextField
        label="Vendor"
        name="vendor"
        value={draft.vendor}
        onChange={set('vendor')}
        list={vendorsId}
        autoComplete="off"
        autoCapitalize="words"
      />
      <Suggested id={descriptionsId} values={suggestions.data?.descriptions} />
      <Suggested id={vendorsId} values={suggestions.data?.vendors} />
      <DateField label="Date" name="date" value={draft.date} onChange={set('date')} required />
      <CheckboxField
        label="This is a refund"
        name="is_refund"
        hint="Money back, or a part sold off the car. It lowers the cost."
        checked={draft.is_refund}
        onChange={set('is_refund')}
      />
      {children}
      <SubmitButton
        onClick={() => {
          another.current = false
        }}
      >
        Save
      </SubmitButton>
      {adding && (
        <SubmitButton
          variant="secondary"
          onClick={() => {
            another.current = true
          }}
        >
          Save and add another
        </SubmitButton>
      )}
    </Form>
  )
}

/** What was typed before, offered while typing. */
function Suggested({ id, values = [] }: { id: string; values?: readonly string[] }) {
  return (
    <datalist id={id}>
      {values.map((value) => (
        <option key={value} value={value} />
      ))}
    </datalist>
  )
}

/**
 * Without receipts it deletes right away, with Undo in the toast instead of a question first. With
 * receipts it asks, because those are gone for good.
 */
function DeleteExpense({
  carId,
  expense,
  files,
  onDeleted,
}: {
  carId: number
  expense: Expense
  files: readonly SavedFile[]
  onDeleted: () => void
}) {
  const showToast = useToast()
  const [busy, setBusy] = useState(false)
  // Set at once, so a second press in the same moment sends nothing either.
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)
  /** How many receipts the question is about. */
  const [asking, setAsking] = useState<number | null>(null)

  const address = receiptsAddress(expense.id)
  const { uploads } = useUploads()
  const here = uploads.filter((upload) => upload.place?.address === address)
  const receipts =
    files.length + savedMeanwhile(files, here).length + here.filter(isActive).length

  const forget = () => {
    forgetPlaces((place) => place.address === address)
  }

  async function remove() {
    if (sending.current) return
    setError(null)
    if (receipts > 0) {
      setAsking(receipts)
      return
    }
    sending.current = true
    setBusy(true)
    try {
      await save(() => deleteExpense(expense.id))
    } catch (caught) {
      setError(describeError(caught))
      // It has receipts by now that are not on screen. Loaded again, the next press asks.
      if (caught instanceof ApiError && caught.status === 409) loadAgain()
      sending.current = false
      setBusy(false)
      return
    }
    forget()
    onDeleted()
    showToast('Deleted the expense', {
      onUndo: async () => {
        await save(() => createExpense(carId, inputOf(expense)))
      },
    })
  }

  return (
    <>
      {error !== null && <ErrorState title="Not deleted" message={error} />}
      {/* Never disabled, so it keeps the focus when deleting fails. */}
      <Button variant="danger" aria-disabled={busy} onClick={() => void remove()}>
        Delete expense
      </Button>
      {asking !== null && (
        <ConfirmDialog
          title="Delete this expense?"
          confirmLabel="Delete expense"
          danger
          onCancel={() => {
            setAsking(null)
          }}
          onConfirm={async () => {
            // Nothing arrives at it any more. When deleting fails, those can be tried again.
            holdBack(address)
            await save(() => deleteExpense(expense.id, { withFiles: true }))
            forget()
            onDeleted()
            showToast(`Deleted the expense and ${countReceipts(asking)}`)
          }}
        >
          <p>This also deletes {countReceipts(asking)}. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </>
  )
}

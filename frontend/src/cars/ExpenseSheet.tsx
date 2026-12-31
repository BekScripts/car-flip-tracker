import { useId, useRef, useState } from 'react'
import { describeError } from '../api/client.ts'
import { save, useLoad, type Loaded } from '../api/data.ts'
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
import { Button } from '../components/Button.tsx'
import { CheckboxField, DateField, MoneyField, SelectField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { useOwnClose } from '../components/own-sheet.ts'
import { Sheet } from '../components/Sheet.tsx'
import { ErrorState, SheetForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '../domain/expenses.ts'
import { today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'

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
  /** The expense to edit, and the list it is in. Without it, the sheet adds one. */
  edit?: { id: number; expenses: Loaded<ExpenseList> }
  onClose: () => void
  /** Closes the sheet once the expense is deleted. Its row goes, so the focus needs a new place. */
  onDeleted: () => void
}

/** Add an expense or refund, or edit or delete one. */
export function ExpenseSheet({ carId, edit, onClose, onDeleted }: ExpenseSheetProps) {
  return (
    <Sheet title={edit ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      {edit ? (
        <SheetForm
          result={edit.expenses}
          find={({ expenses }) => expenses.find(({ id }) => id === edit.id)}
          gone="This expense is not there any more."
        >
          {(expense) => (
            <Expenses carId={carId} expense={expense} onClose={onClose} onDeleted={onDeleted} />
          )}
        </SheetForm>
      ) : (
        <Expenses carId={carId} onClose={onClose} onDeleted={onDeleted} />
      )}
    </Sheet>
  )
}

/** The form for one expense, or for one after the other while adding. */
function Expenses({
  carId,
  expense,
  onClose,
  onDeleted,
}: Omit<ExpenseSheetProps, 'edit'> & { expense?: Expense }) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
  const deleted = useOwnClose(onDeleted)
  // "Save and add another" starts a new form, which keeps the date and vendor.
  const [round, setRound] = useState({
    number: 0,
    draft: expense ? draftOf(expense) : emptyDraft(today(), ''),
    added: null as string | null,
  })

  async function submit(draft: Draft, another: boolean) {
    if (expense) {
      await save(() => updateExpense(expense.id, draft))
      close()
      showToast('Saved the expense')
      return
    }
    await save(() => createExpense(carId, draft))
    if (!another) {
      close()
      showToast(`Added ${describe(draft)}`)
      return
    }
    setRound((previous) => ({
      number: previous.number + 1,
      draft: emptyDraft(draft.date, draft.vendor),
      added: `Added ${describe(draft)}.`,
    }))
  }

  return (
    <>
      {/* Read out after each "Save and add another", since the sheet covers the toast. */}
      <p className="expense-added" role="status">
        {round.added}
      </p>
      <ExpenseForm
        key={round.number}
        start={round.draft}
        adding={!expense}
        onSubmit={submit}
      />
      {expense && <DeleteExpense carId={carId} expense={expense} onDeleted={deleted} />}
    </>
  )
}

function ExpenseForm({
  start,
  adding,
  onSubmit,
}: {
  start: Draft
  adding: boolean
  onSubmit: (draft: Draft, another: boolean) => Promise<void>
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

/** Deletes right away, with Undo in the toast instead of a question first. */
function DeleteExpense({
  carId,
  expense,
  onDeleted,
}: {
  carId: number
  expense: Expense
  onDeleted: () => void
}) {
  const showToast = useToast()
  const [busy, setBusy] = useState(false)
  // Set at once, so a second press in the same moment sends nothing either.
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError(null)
    try {
      await save(() => deleteExpense(expense.id))
    } catch (caught) {
      setError(describeError(caught))
      sending.current = false
      setBusy(false)
      return
    }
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
    </>
  )
}

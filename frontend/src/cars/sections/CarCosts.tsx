import { useEffect, useState } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { useLoad } from '../../api/data.ts'
import { fetchExpenses, type Expense } from '../../api/expenses.ts'
import { Bars } from '../../components/Bars.tsx'
import { Button } from '../../components/Button.tsx'
import { Day, Details } from '../../components/Details.tsx'
import { useFocusLater } from '../../components/focus.ts'
import { List, ListRow } from '../../components/List.tsx'
import { Stat } from '../../components/Stat.tsx'
import { EmptyState, LoadedState } from '../../components/States.tsx'
import { EXPENSE_CATEGORIES } from '../../domain/expenses.ts'
import { PURCHASED_STAGES } from '../../domain/stages.ts'
import { formatDate } from '../../format/date.ts'
import { forgetSaved, useUploads } from '../../files/uploads.ts'
import { formatMoney } from '../../format/money.ts'
import { ExpenseSheet } from '../ExpenseSheet.tsx'
import { countReceipts, receiptsAddress } from '../receiptPlace.ts'

/** What was spent on a bought car: the total, by category, and every expense and refund. */
export function CarCosts({ car }: { car: CarDetail }) {
  // A car that was not bought has no expenses. Its costs are overhead.
  if (!PURCHASED_STAGES.includes(car.stage)) return null
  return <Costs carId={car.id} />
}

function Costs({ carId }: { carId: number }) {
  const expenses = useLoad(`expenses of car ${String(carId)}`, (signal) =>
    fetchExpenses(carId, signal),
  )
  const loaded = expenses.data?.expenses
  useEffect(() => {
    if (loaded) forgetSaved(loaded.flatMap(({ files }) => files.map(({ id }) => id)))
  }, [loaded])
  const { uploads } = useUploads()
  const notAdded = (id: number) =>
    uploads.filter(({ place, state }) => state === 'failed' && place?.address === receiptsAddress(id))
      .length
  // The id of the expense being edited, or 'new'.
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const close = () => {
    setOpen(null)
  }
  // A deleted expense's row goes, so the focus goes to Add expense.
  const [addRef, focusAdd] = useFocusLater<HTMLButtonElement>()

  return (
    <section className="section" aria-labelledby="costs-title">
      <h2 id="costs-title">Expenses</h2>
      <LoadedState result={expenses}>
        {(list) => (
          <>
            <Stat
              label="Expenses so far"
              value={formatMoney(list.total_cents)}
              note={
                list.refunded_cents > 0
                  ? `${formatMoney(list.spent_cents)} spent, ${formatMoney(list.refunded_cents)} back`
                  : undefined
              }
            />
            <Button
              ref={addRef}
              variant="secondary"
              icon="plus"
              onClick={() => {
                setOpen('new')
              }}
            >
              Add expense
            </Button>
            {list.categories.length > 0 && (
              <Bars
                bars={list.categories.map(({ category, total_cents: cents }) => ({
                  label: EXPENSE_CATEGORIES[category],
                  value: cents,
                  text: formatMoney(cents),
                }))}
              />
            )}
            {list.expenses.length === 0 ? (
              <EmptyState title="No expenses yet">
                Add fees, shipping, parts and anything else this car costs, as it happens.
              </EmptyState>
            ) : (
              <List>
                {list.expenses.map((expense) => (
                  <ExpenseRow
                    key={expense.id}
                    expense={expense}
                    notAdded={notAdded(expense.id)}
                    onClick={() => {
                      setOpen(expense.id)
                    }}
                  />
                ))}
              </List>
            )}
          </>
        )}
      </LoadedState>
      {open !== null && (
        <ExpenseSheet
          carId={carId}
          expenses={expenses}
          edit={open === 'new' ? undefined : open}
          onClose={close}
          onDeleted={() => {
            close()
            focusAdd()
          }}
        />
      )}
    </section>
  )
}

/** A refund says so in words and has a minus sign. Its color only repeats that. */
function ExpenseRow({
  expense,
  notAdded,
  onClick,
}: {
  expense: Expense
  /** Receipts that failed and can still be tried again in its sheet. */
  notAdded: number
  onClick: () => void
}) {
  const category = EXPENSE_CATEGORIES[expense.category]
  const subtitle = [
    expense.description === null ? null : category,
    expense.vendor,
    <Day>{formatDate(expense.date)}</Day>,
    expense.files.length > 0 && countReceipts(expense.files.length),
    notAdded > 0 && <span className="receipts-missing">{notAdded} not added</span>,
  ]
  return (
    <ListRow
      onClick={onClick}
      title={expense.description ?? category}
      subtitle={<Details parts={subtitle} />}
      value={
        expense.is_refund ? (
          <span className="refund">{formatMoney(-expense.amount_cents)}</span>
        ) : (
          formatMoney(expense.amount_cents)
        )
      }
      note={expense.is_refund ? <span className="refund-tag">Refund</span> : undefined}
    />
  )
}

import { useState } from 'react'
import type { Car } from '../api/cars.ts'
import type { LoanInput } from '../api/loans.ts'
import {
  DateField,
  MoneyField,
  PercentField,
  SelectField,
  TextAreaField,
  TextField,
} from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { carName } from '../domain/cars.ts'
import { ESTIMATES_NOTE } from '../domain/loans.ts'
import { formatMoney } from '../format/money.ts'
import {
  firstDueOf,
  loanInputOf,
  paymentLeftBehind,
  type LoanDraft,
  type LoanFormState,
  type ShareDraft,
} from './draft.ts'

/**
 * A loan's terms and cars, for adding one or editing one. The API's messages show by their fields,
 * and the ones about the loan as a whole above the form.
 */
export function LoanForm({
  cars,
  start,
  editing = false,
  onSubmit,
}: {
  /** The cars that can be in the loan. */
  cars: readonly Car[]
  start: LoanFormState
  editing?: boolean
  onSubmit: (input: LoanInput) => Promise<void>
}) {
  const [draft, setDraft] = useState(start.draft)
  const [split, setSplit] = useState(start.split)
  const [shares, setShares] = useState<ShareDraft[]>(start.shares)
  const set =
    <K extends keyof LoanDraft>(field: K) =>
    (value: LoanDraft[K]) => {
      setDraft((previous) => ({ ...previous, [field]: value }))
    }
  const setShare = (index: number, change: Partial<ShareDraft>) => {
    setShares((previous) =>
      previous.map((share, i) => (i === index ? { ...share, ...change } : share)),
    )
  }

  const carOptions = cars.map((car) => ({ value: String(car.id), label: carName(car) }))
  const carField = (index: number, label: string) => (
    <SelectField
      label={label}
      name={`shares.${String(index)}.car_id`}
      value={shares[index]?.car_id == null ? null : String(shares[index].car_id)}
      onChange={(value) => {
        setShare(index, { car_id: value === null ? null : Number(value) })
      }}
      options={carOptions}
      required
    />
  )
  const shared = shares.reduce((sum, share) => sum + (share.principal_cents ?? 0), 0)

  return (
    <Form onSubmit={() => onSubmit(loanInputOf({ draft, shares, split }))}>
      <TextField
        label="Lender"
        name="lender"
        value={draft.lender}
        onChange={set('lender')}
        autoCapitalize="words"
        required
      />
      <MoneyField
        label="Amount borrowed"
        name="principal_cents"
        value={draft.principal_cents}
        onChange={set('principal_cents')}
        required
      />
      {split ? (
        <fieldset className="loan-split">
          <legend>Cars and their part of the amount</legend>
          {shares.map((share, index) => (
            <div key={index} className="loan-split__row">
              {carField(index, `Car ${String(index + 1)}`)}
              <MoneyField
                label={`Part for car ${String(index + 1)}`}
                name={`shares.${String(index)}.principal_cents`}
                value={share.principal_cents}
                onChange={(value) => {
                  setShare(index, { principal_cents: value })
                }}
                required
              />
              {shares.length > (editing ? 1 : 2) && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setShares((previous) => previous.filter((_, i) => i !== index))
                  }}
                >
                  Remove car {index + 1}
                </button>
              )}
            </div>
          ))}
          <p className="loan-note" aria-live="polite">
            {draft.principal_cents === null
              ? `The parts add up to ${formatMoney(shared)}.`
              : shared === draft.principal_cents
                ? 'The parts add up to the amount borrowed.'
                : `The parts add up to ${formatMoney(shared)}, ${formatMoney(
                    Math.abs(draft.principal_cents - shared),
                  )} ${shared < draft.principal_cents ? 'short of' : 'more than'} the amount ` +
                  'borrowed.'}
          </p>
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setShares((previous) => [...previous, { car_id: null, principal_cents: null }])
            }}
          >
            Add another car
          </button>
        </fieldset>
      ) : (
        <>
          {carField(0, 'Car')}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setSplit(true)
              setShares((previous) => [
                { car_id: previous[0]?.car_id ?? null, principal_cents: draft.principal_cents },
                { car_id: null, principal_cents: null },
              ])
            }}
          >
            Split it over more cars
          </button>
        </>
      )}
      <PercentField
        label="APR"
        name="apr_basis_points"
        hint={
          editing
            ? 'Empty the APR or the monthly payment, and it is worked out again from the other.'
            : 'Fill in the APR or the monthly payment. The other is worked out.'
        }
        value={draft.apr_basis_points}
        onChange={set('apr_basis_points')}
      />
      <MoneyField
        label="Monthly payment"
        name="monthly_payment_cents"
        hint={
          editing && draft.monthly_payment_cents === null && draft.apr_basis_points !== null
            ? 'Worked out from the APR when you save.'
            : undefined
        }
        value={draft.monthly_payment_cents}
        onChange={set('monthly_payment_cents')}
      />
      {editing && (
        <PaymentFromBefore
          changes={paymentLeftBehind(start.draft, draft)}
          onWorkOut={() => {
            set('monthly_payment_cents')(null)
          }}
        />
      )}
      <TextField
        label="Term in months"
        name="term_months"
        inputMode="numeric"
        value={draft.term_months}
        onChange={set('term_months')}
        required
      />
      <DateField
        label="Start date"
        name="start_date"
        value={draft.start_date}
        onChange={set('start_date')}
        required
      />
      <DateField
        label="First payment due"
        name="first_due_date"
        value={firstDueOf(draft)}
        onChange={set('first_due_date')}
        required
      />
      <MoneyField
        label="Lender fees"
        name="fees_cents"
        hint="Paid to the lender for the loan, apart from interest. They count as loan cost."
        value={draft.fees_cents}
        onChange={set('fees_cents')}
      />
      <TextAreaField label="Notes" name="notes" value={draft.notes} onChange={set('notes')} />
      <p className="loan-note">
        {editing && 'The payments stay, and every figure is worked out again. '}
        No account numbers are needed or kept. {ESTIMATES_NOTE}
      </p>
      <SubmitButton>{editing ? 'Save' : 'Add loan'}</SubmitButton>
    </Form>
  )
}

/**
 * Said when the amount, APR or term changed and the monthly payment did not. It is not changed by
 * itself, because it can be the lender's real figure.
 */
function PaymentFromBefore({
  changes,
  onWorkOut,
}: {
  changes: readonly string[]
  onWorkOut: () => void
}) {
  if (changes.length === 0) return null
  const what =
    changes.length === 1
      ? changes[0]
      : `${changes.slice(0, -1).join(', ')} and ${changes.at(-1) ?? ''}`
  return (
    <div className="loan-stale" role="status">
      <p>
        This is still the monthly payment from before you changed the {what}. Keep it if it is the
        lender’s figure, or work it out again from the new terms.
      </p>
      <button type="button" className="link-button" onClick={onWorkOut}>
        Work out the monthly payment again
      </button>
    </div>
  )
}


import { useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { fetchCars, type Car } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { createLoan, type LoanInput } from '../api/loans.ts'
import { ButtonLink } from '../components/Button.tsx'
import {
  DateField,
  MoneyField,
  PercentField,
  SelectField,
  TextAreaField,
  TextField,
} from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { carName, wholeNumber } from '../domain/cars.ts'
import { addMonths, ESTIMATES_NOTE } from '../domain/loans.ts'
import { PURCHASED_STAGES } from '../domain/stages.ts'
import { today } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import './loans.css'

/** Add a loan for one car, or split it over more. Opened with ?car= from a car page. */
export default function AddLoanPage() {
  const [params] = useSearchParams()
  const from = params.get('car')
  // Only bought cars can be in a loan.
  const cars = useLoad('cars for a loan', async (signal) =>
    (await fetchCars('', signal)).filter((car) => PURCHASED_STAGES.includes(car.stage)),
  )
  return (
    <>
      <PageHeader
        title="Add a loan"
        back={from ? { to: `/cars/${from}`, label: 'Car' } : { to: '/loans', label: 'Loans' }}
      />
      <LoadedState result={cars}>
        {(bought) =>
          bought.length === 0 ? (
            <EmptyState
              title="No bought cars yet"
              action={<ButtonLink to="/cars/new">Add a car</ButtonLink>}
            >
              A loan is for one or more cars you bought.
            </EmptyState>
          ) : (
            <LoanForm cars={bought} carId={from === null ? null : Number(from)} />
          )
        }
      </LoadedState>
    </>
  )
}

/** What is typed. Text stays as typed: the API trims it and blank means none. */
interface LoanDraft extends Omit<LoanInput, 'term_months' | 'shares' | 'first_due_date'> {
  term_months: string
  /** Follows the start date until it is changed. */
  first_due_date: string | null
}

interface ShareDraft {
  car_id: number | null
  principal_cents: number | null
}

function LoanForm({ cars, carId }: { cars: Car[]; carId: number | null }) {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [draft, setDraft] = useState<LoanDraft>({
    lender: '',
    start_date: today(),
    principal_cents: null,
    apr_basis_points: null,
    monthly_payment_cents: null,
    term_months: '',
    first_due_date: null,
    fees_cents: null,
    notes: '',
  })
  const [split, setSplit] = useState(false)
  const [shares, setShares] = useState<ShareDraft[]>([
    { car_id: cars.some((car) => car.id === carId) ? carId : null, principal_cents: null },
  ])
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
  const firstDue =
    draft.first_due_date ?? (draft.start_date === null ? null : addMonths(draft.start_date, 1))

  async function submit() {
    const input: LoanInput = {
      ...draft,
      first_due_date: firstDue,
      term_months: wholeNumber(draft.term_months),
      fees_cents: draft.fees_cents ?? 0,
      shares: split
        ? shares
        : [{ car_id: shares[0]?.car_id ?? null, principal_cents: draft.principal_cents }],
    }
    const loan = await save(() => createLoan(input))
    navigate(`/loans/${String(loan.id)}`, { replace: true })
    showToast(`Added the loan from ${loan.lender}`)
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
    <Form onSubmit={submit}>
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
              {shares.length > 2 && (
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
        hint="Fill in the APR or the monthly payment. The other is worked out."
        value={draft.apr_basis_points}
        onChange={set('apr_basis_points')}
      />
      <MoneyField
        label="Monthly payment"
        name="monthly_payment_cents"
        value={draft.monthly_payment_cents}
        onChange={set('monthly_payment_cents')}
      />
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
        value={firstDue}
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
        No account numbers are needed or kept. {ESTIMATES_NOTE}
      </p>
      <SubmitButton>Add loan</SubmitButton>
    </Form>
  )
}

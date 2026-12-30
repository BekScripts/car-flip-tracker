import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { parseMoney } from '../format/money.ts'
import { formatHundredths } from '../format/hundredths.ts'
import { parsePercent } from '../format/percent.ts'
import { Field, FieldNotes } from './Field.tsx'
import { useField } from './form-context.ts'

interface FieldProps {
  label: string
  /** The API's name for this field, so its validation errors land here. */
  name: string
  hint?: string
  required?: boolean
}

interface TextFieldProps extends FieldProps {
  value: string
  onChange: (value: string) => void
}

type InputHelp = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'autoCapitalize' | 'autoComplete' | 'inputMode' | 'list' | 'maxLength' | 'placeholder'
>

export function TextField({
  label,
  name,
  hint,
  value,
  onChange,
  ...rest
}: TextFieldProps & InputHelp) {
  const { frame, input } = useField(name, hint)
  return (
    <Field label={label} frame={frame}>
      <input
        type="text"
        {...rest}
        {...input}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </Field>
  )
}

export function TextAreaField({ label, name, hint, value, onChange, ...rest }: TextFieldProps) {
  const { frame, input } = useField(name, hint)
  return (
    <Field label={label} frame={frame}>
      <textarea
        rows={4}
        {...rest}
        {...input}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </Field>
  )
}

/** One choice from a list. The value is null until something is chosen. */
export function SelectField<T extends string>({
  label,
  name,
  hint,
  value,
  onChange,
  options,
  ...rest
}: FieldProps & {
  value: T | null
  onChange: (value: T | null) => void
  options: readonly { value: T; label: string }[]
}) {
  const { frame, input } = useField(name, hint)
  return (
    <Field label={label} frame={frame}>
      <select
        {...rest}
        {...input}
        value={value ?? ''}
        onChange={(event) => {
          const chosen = options.find((option) => option.value === event.target.value)
          onChange(chosen?.value ?? null)
        }}
      >
        <option value="">Choose…</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  )
}

export function CheckboxField({
  label,
  name,
  hint,
  checked,
  onChange,
}: Omit<FieldProps, 'required'> & { checked: boolean; onChange: (checked: boolean) => void }) {
  const { frame, input } = useField(name, hint)
  return (
    <div className="field">
      <label className="field__checkbox">
        <input
          type="checkbox"
          {...input}
          checked={checked}
          onChange={(event) => {
            onChange(event.target.checked)
          }}
        />
        {label}
      </label>
      <FieldNotes frame={frame} />
    </div>
  )
}

/** A date without a time, as "2026-12-29". Null while empty or incomplete. */
export function DateField({
  label,
  name,
  hint,
  value,
  onChange,
  ...rest
}: FieldProps & {
  value: string | null
  onChange: (value: string | null) => void
  /** The earliest and latest date allowed, as "2026-12-29". */
  min?: string
  max?: string
}) {
  const { frame, input } = useField(name, hint)
  return (
    <Field label={label} frame={frame}>
      <input
        type="date"
        {...rest}
        {...input}
        value={value ?? ''}
        onChange={(event) => {
          onChange(event.target.value || null)
        }}
      />
    </Field>
  )
}

interface AmountFieldProps extends FieldProps {
  value: number | null
  /**
   * The value is null while the field is empty or cannot be read. The problem tells the two apart:
   * it says what to type when the field cannot be read, and is '' otherwise. An unreadable field
   * cannot be submitted in a Form. Outside one, show the problem through FormContext.
   */
  onChange: (value: number | null, problem: string) => void
  /** Focus it as soon as it appears, when typing the amount is the first thing to do. */
  autoFocus?: boolean
}

/** Dollars, given as integer cents. */
export function MoneyField(props: AmountFieldProps) {
  return <AmountField {...props} parse={parseMoney} symbol="$" example="1,250.50" />
}

/** A percentage, given as integer basis points: 7.25% is 725. */
export function PercentField(props: AmountFieldProps) {
  return <AmountField {...props} parse={parsePercent} symbol="%" example="7.25" />
}

function AmountField({
  label,
  name,
  hint,
  required,
  autoFocus,
  value,
  onChange,
  parse,
  symbol,
  example,
}: AmountFieldProps & {
  parse: (text: string) => number | null
  symbol: '$' | '%'
  example: string
}) {
  const { frame, input } = useField(name, hint)
  const ref = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')

  const read = (text: string) => {
    const amount = parse(text)
    return amount !== null && amount >= 0 ? amount : null
  }
  const show = (amount: number | null) => (amount === null ? '' : formatHundredths(amount))

  // Keep the text as typed, unless the value was changed from outside.
  const text = read(typed) === value ? typed : show(value)

  // The browser then counts the field as invalid, and Form shows the message.
  const problemOf = (typedText: string) =>
    typedText.trim() !== '' && read(typedText) === null ? `Enter an amount like ${example}` : ''
  const problem = problemOf(text)
  useEffect(() => {
    ref.current?.setCustomValidity(problem)
  }, [problem])

  // Not the autoFocus attribute, which runs before a sheet around the field has opened.
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  return (
    <Field label={label} frame={frame}>
      <span className={symbol === '$' ? 'amount amount--before' : 'amount amount--after'}>
        <span className="amount__symbol" aria-hidden="true">
          {symbol}
        </span>
        <input
          ref={ref}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          required={required}
          {...input}
          value={text}
          onChange={(event) => {
            setTyped(event.target.value)
            onChange(read(event.target.value), problemOf(event.target.value))
          }}
          onBlur={() => {
            // Show how it was understood.
            if (value !== null) setTyped(show(value))
          }}
        />
      </span>
    </Field>
  )
}

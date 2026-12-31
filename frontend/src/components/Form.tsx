import { useContext, useRef, useState, type ReactNode, type SubmitEvent } from 'react'
import { flushSync } from 'react-dom'
import { ApiError, describeError } from '../api/client.ts'
import { Button } from './Button.tsx'
import { FormContext } from './form-context.ts'
import { ErrorState } from './States.tsx'
import './Form.css'

interface FormProps {
  /** Save the values. When this throws, the form shows why and keeps what was typed. */
  onSubmit: () => Promise<void>
  children: ReactNode
}

/**
 * Holds fields and a SubmitButton. A field whose name matches the API's field name shows the
 * API's validation errors by itself. Errors that match no field are shown above the form.
 */
export function Form({ onSubmit, children }: FormProps) {
  const [saving, setSaving] = useState(false)
  // Set at once, so a second press or Enter in the same moment sends nothing either.
  const sending = useRef(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  /** Show the errors, then go to the first field that has one. */
  function showErrors(form: HTMLFormElement, fieldErrors: Record<string, string>) {
    // Rendered right away, so a screen reader finds the error when the field gets the focus.
    flushSync(() => {
      setErrors(fieldErrors)
    })
    for (const control of controlsOf(form)) {
      if (Object.hasOwn(fieldErrors, control.name)) {
        control.focus()
        return
      }
    }
  }

  async function submit(form: HTMLFormElement) {
    setFormError(null)
    const invalid = controlsOf(form).filter((control) => !control.validity.valid)
    showErrors(form, Object.fromEntries(invalid.map((c) => [c.name, c.validationMessage])))
    if (invalid.length > 0) return

    sending.current = true
    setSaving(true)
    try {
      await onSubmit()
    } catch (error) {
      const names = new Set(controlsOf(form).map((control) => control.name))
      const all = Object.entries(error instanceof ApiError ? error.fieldErrors : {})
      const elsewhere = all.filter(([name]) => !names.has(name))
      if (all.length === 0) setFormError(describeError(error))
      else if (elsewhere.length > 0) setFormError(elsewhere.map(describeFieldError).join(' '))
      showErrors(form, Object.fromEntries(all))
    } finally {
      sending.current = false
      setSaving(false)
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    // A form in a sheet can sit inside another form as far as React is concerned.
    event.stopPropagation()
    if (!sending.current) void submit(event.currentTarget)
  }

  return (
    <FormContext value={{ saving, errors }}>
      <form
        className="form"
        noValidate
        onSubmit={handleSubmit}
        onChange={(event) => {
          // An error goes away once its field is changed.
          const { name } = event.target as unknown as FormControl
          if (Object.hasOwn(errors, name)) {
            setErrors(Object.fromEntries(Object.entries(errors).filter(([key]) => key !== name)))
          }
        }}
      >
        {formError !== null && <ErrorState title="Not saved" message={formError} />}
        {children}
      </form>
    </FormContext>
  )
}

/**
 * A form can have more than one, such as "Save" and "Save and add another". The first one is used
 * when Enter is pressed. onClick runs just before the form is submitted, so it can tell which one.
 * While saving it is never disabled, so it keeps the focus when saving fails, and a second press
 * sends nothing.
 */
export function SubmitButton({
  children,
  variant,
  onClick,
  disabled = false,
}: {
  children: string
  variant?: 'primary' | 'secondary'
  onClick?: () => void
  /** While something the form needs is not ready. Pressing Enter still submits: check there too. */
  disabled?: boolean
}) {
  const { saving } = useContext(FormContext)
  return (
    <Button
      type="submit"
      variant={variant}
      disabled={disabled}
      aria-disabled={saving}
      onClick={(event) => {
        if (saving) event.preventDefault()
        else onClick?.()
      }}
    >
      {saving ? 'Saving…' : children}
    </Button>
  )
}

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function controlsOf(form: HTMLFormElement): FormControl[] {
  return [...form.elements].filter(
    (element): element is FormControl =>
      (element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement) &&
      element.name !== '',
  )
}

/** ['purchase_date', 'Field required'] is "Purchase date: Field required." */
function describeFieldError([name, message]: [string, string]): string {
  const sentence = message.endsWith('.') ? message : `${message}.`
  const label = name.replaceAll(/[_.]/g, ' ')
  return label === '' ? sentence : `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${sentence}`
}

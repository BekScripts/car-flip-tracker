import { createContext, useContext, useId } from 'react'

export interface FormState {
  saving: boolean
  /** Problems by field name. */
  errors: Readonly<Record<string, string>>
}

export const FormContext = createContext<FormState>({ saving: false, errors: {} })

/** What a field needs to show its error and hint, and to tie them to its input. */
export function useField(name: string, hint: string | undefined) {
  const id = useId()
  const { errors } = useContext(FormContext)
  const error = Object.hasOwn(errors, name) ? errors[name] : undefined
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [error !== undefined && errorId, hint !== undefined && hintId]
    .filter(Boolean)
    .join(' ')
  return {
    error,
    frame: { id, hint, hintId, error, errorId },
    input: {
      id,
      name,
      'aria-invalid': error !== undefined,
      'aria-describedby': describedBy || undefined,
    },
  }
}

export type FieldFrame = ReturnType<typeof useField>['frame']

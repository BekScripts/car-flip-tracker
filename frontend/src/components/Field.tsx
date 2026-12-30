import type { ReactNode } from 'react'
import type { FieldFrame } from './form-context.ts'

/** The label, hint and error around an input. Screens use the fields in fields.tsx instead. */
export function Field({
  label,
  frame,
  children,
}: {
  label: string
  frame: FieldFrame
  children: ReactNode
}) {
  return (
    <div className="field">
      <label htmlFor={frame.id}>{label}</label>
      {children}
      <FieldNotes frame={frame} />
    </div>
  )
}

export function FieldNotes({ frame: { hint, hintId, error, errorId } }: { frame: FieldFrame }) {
  return (
    <>
      {error !== undefined && (
        <p id={errorId} className="field__error">
          {error}
        </p>
      )}
      {hint !== undefined && (
        <p id={hintId} className="field__hint">
          {hint}
        </p>
      )}
    </>
  )
}

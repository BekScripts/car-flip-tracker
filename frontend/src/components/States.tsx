import { use, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useFormStart, type Loaded } from '../api/data.ts'
import { Button } from './Button.tsx'
import { retryPressed, retryShown } from './focus.ts'
import { Icon } from './Icon.tsx'
import { OutOfSight } from './out-of-sight.ts'
import './States.css'

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  if (use(OutOfSight)) return null
  return (
    <div className="card card--loading" role="status" data-loading>
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  )
}

/** Explains what will be here, with a Button or ButtonLink to get started. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children !== undefined && <p>{children}</p>}
      {action}
    </div>
  )
}

/**
 * Something went wrong. Pass onRetry when trying again can help. Try again goes away while it
 * loads. Then the focus goes to the new Try again when it failed again, or to what loaded.
 */
export function ErrorState({
  title,
  message,
  onRetry,
}: {
  title?: string
  message: string
  onRetry?: () => void
}) {
  return (
    <>
      <div className="card card--error card--icon" role="alert">
        <Icon name="warning" />
        <div>
          {title !== undefined && <strong>{title}</strong>}
          <p>{message}</p>
        </div>
      </div>
      {onRetry && <RetryButton onRetry={onRetry} />}
    </>
  )
}

/** The button of an ErrorState, for a part that says what failed in its own room. */
export function RetryButton({ onRetry }: { onRetry: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = ref.current
    if (button === null) return
    retryShown(button)
    // It also goes when everything loads again without a press, such as when the app comes back.
    return () => {
      if (document.activeElement === button) retryPressed(button)
    }
  }, [])
  return (
    <Button
      ref={ref}
      variant="secondary"
      icon="retry"
      onClick={(event) => {
        retryPressed(event.currentTarget)
        onRetry()
      }}
    >
      Try again
    </Button>
  )
}

/** Shows the right state for a useLoad result, and the children once there is data. */
export function LoadedState<T>({
  result,
  loadingLabel,
  children,
}: {
  result: Loaded<T>
  loadingLabel?: string
  children: (data: T) => ReactNode
}) {
  const { data, error, reload } = result
  return (
    <>
      {error !== null && <ErrorState title="Could not load" message={error} onRetry={reload} />}
      {data !== undefined ? children(data) : error === null && <LoadingState label={loadingLabel} />}
    </>
  )
}

const WAITING = 'Loading the latest values…'

/**
 * LoadedState for a form on the page. The children get what the form starts from, once that is up
 * to date, and the same from then on. When loading again fails, the form stays under the error.
 * Give it a key when it can be about something else.
 */
export function LoadedForm<T>({
  result,
  children,
}: {
  result: Loaded<T>
  children: (start: T) => ReactNode
}) {
  const start = useFormStart(result)
  // Not of the first answer, when there is nothing older to speak of.
  const label = result.data === undefined ? undefined : WAITING
  return (
    <LoadedState result={{ ...result, data: start }} loadingLabel={label}>
      {children}
    </LoadedState>
  )
}

/**
 * In a sheet, until its form can start: the values are loading again, or that failed. Once the
 * form is there, what loads again under the sheet is no longer its concern.
 */
export function SheetWaiting({ result: { error, reload } }: { result: Loaded<unknown> }) {
  if (error === null) return <LoadingState label={WAITING} />
  return <ErrorState title="Could not load the latest values" message={error} onRetry={reload} />
}

/**
 * The form in a sheet that changes something saved. It waits until that is up to date, and says so.
 * Then `find` picks what the form starts from, and `gone` is said when it is not there any more.
 */
export function SheetForm<Data, Start>({
  result,
  find,
  gone,
  duringSaves,
  children,
}: {
  result: Loaded<Data>
  find: (data: Data) => Start | undefined
  gone: string
  /** See useFormStart. */
  duringSaves?: boolean
  children: (start: Start) => ReactNode
}) {
  const data = useFormStart(result, { duringSaves })
  if (data === undefined) return <SheetWaiting result={result} />
  const start = find(data)
  return start === undefined ? <p role="status">{gone}</p> : children(start)
}

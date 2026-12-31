import { use, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Loaded } from '../api/data.ts'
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

function RetryButton({ onRetry }: { onRetry: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (ref.current) retryShown(ref.current)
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
  children,
}: {
  result: Loaded<T>
  children: (data: T) => ReactNode
}) {
  const { data, error, reload } = result
  return (
    <>
      {error !== null && <ErrorState title="Could not load" message={error} onRetry={reload} />}
      {data !== undefined ? children(data) : error === null && <LoadingState />}
    </>
  )
}

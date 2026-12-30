import type { ReactNode } from 'react'
import type { Loaded } from '../api/data.ts'
import { Button } from './Button.tsx'
import { Icon } from './Icon.tsx'
import './States.css'

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="card card--loading" role="status">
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

/** Something went wrong. Pass onRetry when trying again can help. */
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
      {onRetry && (
        <Button variant="secondary" icon="retry" onClick={onRetry}>
          Try again
        </Button>
      )}
    </>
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

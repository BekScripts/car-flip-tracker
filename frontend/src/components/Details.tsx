import { Fragment, type ReactNode } from 'react'

/** A date that is never broken over two lines. */
export function Day({ children }: { children: ReactNode }) {
  return <span className="day">{children}</span>
}

/** The details of a row that are there, with " · " between them. */
export function Details({ parts }: { parts: ReactNode[] }) {
  const present = parts.filter(
    (part) => part !== null && part !== undefined && part !== false && part !== '',
  )
  return present.map((part, index) => (
    // Always in the same order, so the place is the key.
    <Fragment key={index}>
      {index > 0 && ' · '}
      {part}
    </Fragment>
  ))
}

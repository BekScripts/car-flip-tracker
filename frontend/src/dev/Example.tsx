import type { ReactNode } from 'react'

/** One part on the component page, under its name. */
export function Example({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

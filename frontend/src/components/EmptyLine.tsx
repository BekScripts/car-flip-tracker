import type { ReactNode } from 'react'
import './EmptyLine.css'

/** What a Panel says when it has nothing to list. The button to add something is in its heading row. */
export function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="empty-line">{children}</p>
}

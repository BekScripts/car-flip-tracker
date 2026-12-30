import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { Icon } from './Icon.tsx'
import './AlertRow.css'

/**
 * Something that needs doing, as a link on the warning band: a warning icon, what it is ("Overdue
 * loan payment"), who or what it is about, and the amount.
 */
export function AlertRow({
  to,
  title,
  detail,
  amount,
}: {
  to: string
  title: string
  detail?: ReactNode
  amount: ReactNode
}) {
  return (
    <Link to={to} className="alert-row">
      <Icon name="warning" />
      <span className="alert-row__words">
        <strong>{title}</strong> {detail}
      </span>
      <span className="alert-row__amount">{amount}</span>
    </Link>
  )
}

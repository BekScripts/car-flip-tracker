import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'wouter'
import './Button.css'

type Variant = 'primary' | 'secondary' | 'danger'

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  variant?: Variant
}

/** Fills its container, except in a page header. */
export function Button({ variant = 'primary', type = 'button', ...rest }: ButtonProps) {
  return <button {...rest} type={type} className={`button button--${variant}`} />
}

/** Looks like a button, but goes to another screen. */
export function ButtonLink({
  to,
  variant = 'primary',
  children,
}: {
  to: string
  variant?: Variant
  children: ReactNode
}) {
  return (
    <Link to={to} className={`button button--${variant}`}>
      {children}
    </Link>
  )
}

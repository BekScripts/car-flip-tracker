import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'wouter'
import { Icon } from './Icon.tsx'
import type { IconName } from './icons.ts'
import './Button.css'

/**
 * Primary for the one next step of a screen, secondary for other actions, quiet for moves and
 * links, and danger for deleting. Danger is outlined, except for the button that deletes in a
 * confirmation: that one is `danger-filled`, so it never looks like Cancel beside it.
 */
type Variant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-filled'

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  variant?: Variant
  /** Drawn before the label. */
  icon?: IconName
}

/** Fills its container, except in a page header. A quiet one is only as wide as its label. */
export function Button({
  variant = 'primary',
  type = 'button',
  icon,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button {...rest} type={type} className={`button button--${variant}`}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  )
}

/** Looks like a button, but goes to another screen. */
export function ButtonLink({
  to,
  variant = 'primary',
  icon,
  children,
}: {
  to: string
  variant?: Variant
  icon?: IconName
  children: ReactNode
}) {
  return (
    <Link to={to} className={`button button--${variant}`}>
      {icon && <Icon name={icon} />}
      {children}
    </Link>
  )
}

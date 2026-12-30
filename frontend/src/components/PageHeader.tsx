import { useEffect, type ReactNode } from 'react'
import { Link } from 'wouter'
import { Icon } from './Icon.tsx'
import './PageHeader.css'

interface PageHeaderProps {
  title: string
  /** Where the back link goes. The installed app has no browser back button. */
  back?: { to: string; label: string }
  /** A Button or ButtonLink. */
  action?: ReactNode
}

/** The top of every screen. Also names the browser tab. */
export function PageHeader({ title, back, action }: PageHeaderProps) {
  useEffect(() => {
    document.title = `${title} · Car Flip Tracker`
  }, [title])

  return (
    <header className="page-header">
      {back && (
        <Link to={back.to} className="page-header__back">
          <Icon name="back" />
          {back.label}
        </Link>
      )}
      <div className="page-header__row">
        <h1>{title}</h1>
        {action !== undefined && <div className="page-header__action">{action}</div>}
      </div>
    </header>
  )
}

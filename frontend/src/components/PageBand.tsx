import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { Icon } from './Icon.tsx'
import './PageBand.css'

interface PageBandProps {
  title: string
  /**
   * The title is the h1 of a screen, and its band runs across the whole page. Only an example on the
   * component page is lower.
   */
  level?: 1 | 3
  /** Where the back link goes. The installed app has no browser back button. */
  back?: { to: string; label: string }
  /** An img, cut to fit. Leave it out when there is none: no empty picture. */
  picture?: ReactNode
  /** Beside the title, such as a StageChip and the days in the stage. */
  beside?: ReactNode
  /** Facts under the title. */
  children?: ReactNode
  /** One main Button, and others such as a MenuButton. */
  actions?: ReactNode
  /** Keeps the actions beside the title on a phone too, where both fit. For one short button. */
  actionsBeside?: boolean
  /** What belongs to the whole page: a StageStrip, a FigureStrip, SectionLinks. */
  below?: ReactNode
}

/**
 * The band across the top of a page: what it is, where it stands, and what can be done. It does not
 * name the browser tab. PageHeader does.
 */
export function PageBand({
  title,
  level = 1,
  back,
  picture,
  beside,
  children,
  actions,
  actionsBeside = false,
  below,
}: PageBandProps) {
  const Title = `h${String(level)}` as 'h1' | 'h3'
  const classes = ['page-band']
  if (level === 1) classes.push('page-band--page')
  if (actionsBeside) classes.push('page-band--beside')
  return (
    <header className={classes.join(' ')}>
      {back && (
        <Link to={back.to} className="page-band__back">
          <Icon name="back" />
          {back.label}
        </Link>
      )}
      <div className="page-band__top">
        {picture !== undefined && <div className="page-band__picture">{picture}</div>}
        <div className="page-band__who">
          <div className="page-band__name">
            <Title className="page-band__title">{title}</Title>
            {beside}
          </div>
          {children !== undefined && <div className="page-band__facts">{children}</div>}
        </div>
        {actions !== undefined && <div className="page-band__actions">{actions}</div>}
      </div>
      {below !== undefined && <div className="page-band__below">{below}</div>}
    </header>
  )
}

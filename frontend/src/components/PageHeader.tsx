import { useEffect, type ReactNode } from 'react'
import { PageBand } from './PageBand.tsx'

interface PageHeaderProps {
  title: string
  /** Where the back link goes. The installed app has no browser back button. */
  back?: { to: string; label: string }
  /** A Button or ButtonLink. It stays beside the title, where both fit. */
  action?: ReactNode
  /** In place of `action`, for several buttons: on a phone they get a row of their own. */
  actions?: ReactNode
  /** The parts of a PageBand, for a screen about one thing, such as a car. */
  picture?: ReactNode
  beside?: ReactNode
  below?: ReactNode
  /** Facts under the title. */
  children?: ReactNode
}

/** The top of every screen: its band, first in the page. Also names the browser tab. */
export function PageHeader({
  title,
  back,
  action,
  actions,
  picture,
  beside,
  below,
  children,
}: PageHeaderProps) {
  useEffect(() => {
    document.title = `${title} · Car Flip Tracker`
  }, [title])

  return (
    <PageBand
      title={title}
      back={back}
      picture={picture}
      beside={beside}
      // A screen may say "loaded && …", and false is no button.
      actions={actions ?? (action === false ? undefined : action)}
      actionsBeside={actions === undefined}
      below={below}
    >
      {children}
    </PageBand>
  )
}

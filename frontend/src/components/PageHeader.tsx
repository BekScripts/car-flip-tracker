import { useEffect, type ReactNode } from 'react'
import { PageBand } from './PageBand.tsx'

interface PageHeaderProps {
  title: string
  /** Where the back link goes. The installed app has no browser back button. */
  back?: { to: string; label: string }
  /** A Button or ButtonLink. */
  action?: ReactNode
  /** Facts under the title. */
  children?: ReactNode
}

/** The top of every screen: its band, first in the page. Also names the browser tab. */
export function PageHeader({ title, back, action, children }: PageHeaderProps) {
  useEffect(() => {
    document.title = `${title} · Car Flip Tracker`
  }, [title])

  return (
    <PageBand
      title={title}
      back={back}
      // A screen may say "loaded && …", and false is no button.
      actions={action === false ? undefined : action}
      actionsBeside
    >
      {children}
    </PageBand>
  )
}

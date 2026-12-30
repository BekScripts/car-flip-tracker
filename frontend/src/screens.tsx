import type { ComponentType, ReactNode } from 'react'
import HomePage from './HomePage.tsx'
import MorePage from './MorePage.tsx'

interface Tab {
  path: string
  label: string
  /** Shapes inside a 24 x 24 box, drawn as lines. */
  icon: ReactNode
}

/** The tabs, in order. Add one together with its screen. */
export const TABS: readonly Tab[] = [
  {
    path: '/',
    label: 'Home',
    icon: <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />,
  },
  {
    path: '/more',
    label: 'More',
    icon: <path d="M4 7h16M4 12h16M4 17h16" />,
  },
]

/** Every screen by its URL. A path like "/cars/:id" gives its screen { params: { id } }. */
export const SCREENS: Readonly<
  Record<string, ComponentType<{ params: Record<string, string | undefined> }>>
> = {
  '/': HomePage,
  '/more': MorePage,
}

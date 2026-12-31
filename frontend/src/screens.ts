import type { ComponentType } from 'react'
import BidPage from './bids/BidPage.tsx'
import BusinessPage from './business/BusinessPage.tsx'
import CarCountPage from './business/CarCountPage.tsx'
import OverheadPage from './business/OverheadPage.tsx'
import ReportsPage from './business/ReportsPage.tsx'
import AddCarPage from './cars/AddCarPage.tsx'
import CarPage from './cars/CarPage.tsx'
import CarsPage from './cars/CarsPage.tsx'
import EditCarPage from './cars/EditCarPage.tsx'
import HomePage from './HomePage.tsx'
import AddLoanPage from './loans/AddLoanPage.tsx'
import EditLoanPage from './loans/EditLoanPage.tsx'
import LoanPage from './loans/LoanPage.tsx'
import LoansPage from './loans/LoansPage.tsx'
import MorePage from './MorePage.tsx'

interface Tab {
  path: string
  label: string
  /** The `d` of an SVG path in a 24 x 24 box, drawn as lines. */
  icon: string
}

/** The tabs, in order. Add one together with its screen. */
export const TABS: readonly Tab[] = [
  {
    path: '/',
    label: 'Home',
    icon: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  },
  {
    path: '/cars',
    label: 'Cars',
    icon: 'M5 17H3v-5l2-5h14l2 5v5h-2M3 12h18M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  },
  {
    path: '/loans',
    label: 'Loans',
    icon: 'M3 7h18v10H3zM7 12h.01M17 12h.01M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5',
  },
  {
    path: '/business',
    label: 'Business',
    icon: 'M3 8h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM8 8V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M3 13h18',
  },
  { path: '/more', label: 'More', icon: 'M4 7h16M4 12h16M4 17h16' },
]

/**
 * Every screen by its URL. A path like "/cars/:id" gives its screen { params: { id } }.
 * The first path that matches wins, so "/cars/new" comes before "/cars/:id".
 */
export const SCREENS: Readonly<
  Record<string, ComponentType<{ params: Record<string, string | undefined> }>>
> = {
  '/': HomePage,
  '/cars': CarsPage,
  '/cars/new': AddCarPage,
  '/cars/:id': CarPage,
  '/cars/:id/edit': EditCarPage,
  '/bid': BidPage,
  '/loans': LoansPage,
  '/loans/new': AddLoanPage,
  '/loans/:id': LoanPage,
  '/loans/:id/edit': EditLoanPage,
  '/business': BusinessPage,
  '/business/overhead': OverheadPage,
  '/business/reports': ReportsPage,
  '/business/car-count': CarCountPage,
  '/more': MorePage,
}

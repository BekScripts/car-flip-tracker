import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Car } from './api/cars.ts'
import type { Summary } from './api/summary.ts'
import App from './App.tsx'
import { jsonResponse, stubApi } from './testing.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

function car(fields: Partial<Car>): Car {
  return {
    id: 1,
    year: 2018,
    make: 'Toyota',
    model: 'Camry',
    trim: null,
    vin: null,
    color: null,
    mileage: null,
    body_type: null,
    title_type: null,
    auction_source: null,
    lot_number: null,
    location: null,
    link: null,
    damage_notes: null,
    notes: null,
    stage: 'bidding',
    stage_date: '2026-03-02',
    auction_date: null,
    max_bid_cents: null,
    purchase_price_cents: null,
    purchase_date: null,
    asking_price_cents: null,
    listed_date: null,
    listed_where: null,
    sale_price_cents: null,
    sale_date: null,
    buyer_name: null,
    lost_sold_for_cents: null,
    created_at: '2026-03-02T15:00:00Z',
    updated_at: '2026-03-02T15:00:00Z',
    ...fields,
  }
}

const empty: Summary = {
  year: 2026,
  money_tied_up_cents: 0,
  profit_cents: 0,
  cars_sold: 0,
  average_profit_cents: null,
  average_days_held: null,
  in_progress: [],
  recently_sold: [],
  has_cars: false,
}

function openHome(summary: Summary) {
  stubApi({
    'GET /api/auth/me': () => jsonResponse(200, { email: 'owner@example.com' }),
    'GET /api/summary': () => jsonResponse(200, summary),
  })
  render(<App />)
}

const stat = (label: string) => screen.getByText(label).closest('dl')?.textContent

describe('the home screen', () => {
  it('helps to add the first car', async () => {
    openHome(empty)

    expect(await screen.findByText('No cars yet')).toBeDefined()
    expect(
      screen.getByRole('link', { name: 'Add your first car' }).getAttribute('href'),
    ).toBe('/cars/new')
    expect(screen.queryByText('Money tied up')).toBeNull()
  })

  it('shows unsold cars by stage, and no profit yet', async () => {
    openHome({
      ...empty,
      money_tied_up_cents: 1_573_450,
      has_cars: true,
      in_progress: [
        car({ id: 1, max_bid_cents: 600_000 }),
        car({ id: 2, make: 'Honda', model: 'Accord', stage: 'repair' }),
        car({ id: 3, make: 'Ford', model: 'F-150', stage: 'repair' }),
      ],
    })

    expect(await screen.findByText('Money tied up')).toBeDefined()
    expect(stat('Money tied up')).toBe('Money tied up$15,734.50')
    expect(stat('Profit 2026')).toBe('Profit 2026$0.00')
    expect(stat('Cars sold 2026')).toBe('Cars sold 20260')
    expect(stat('Average profit per car')).toBe('Average profit per carNone yet')
    expect(stat('Average days held')).toBe('Average days heldNone yet')

    const repair = screen.getByRole('region', { name: 'Repair 2' })
    expect(
      within(repair).getByRole('link', { name: /Honda Accord/ }).getAttribute('href'),
    ).toBe('/cars/2')
    expect(screen.getByRole('region', { name: 'Bidding 1' }).textContent).toContain('Max bid')
    expect(screen.queryByRole('region', { name: 'Recently sold' })).toBeNull()
  })

  it('shows a loss with its sign, and the recent sales', async () => {
    openHome({
      ...empty,
      profit_cents: -42_500,
      cars_sold: 2,
      average_profit_cents: -21_250,
      average_days_held: 52,
      has_cars: true,
      recently_sold: [
        {
          car: car({ id: 4, stage: 'sold', sale_date: '2026-05-15', sale_price_cents: 807_500 }),
          profit_cents: -82_500,
        },
        {
          car: car({ id: 5, make: 'Honda', stage: 'sold', sale_date: '2026-04-02' }),
          profit_cents: 40_000,
        },
      ],
    })

    expect(await screen.findByText('Profit 2026')).toBeDefined()
    expect(stat('Profit 2026')).toBe('Profit 2026−\u2060$425.00')
    expect(stat('Cars sold 2026')).toBe('Cars sold 20262')
    expect(stat('Average profit per car')).toBe('Average profit per car−\u2060$212.50')
    expect(stat('Average days held')).toBe('Average days held52')

    const sold = within(screen.getByRole('region', { name: 'Recently sold' })).getAllByRole('link')
    expect(sold.map((link) => link.textContent)).toEqual([
      '2018 Toyota CamrySold May 15, 2026−\u2060$825.00',
      '2018 Honda CamrySold Apr 2, 2026+$400.00',
    ])
    expect(sold[0]?.getAttribute('href')).toBe('/cars/4')
    expect(screen.getByText('No cars in progress')).toBeDefined()
  })
})

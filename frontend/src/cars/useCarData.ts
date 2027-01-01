import { fetchAtBid, fetchEstimates, type AtBid, type SavedEstimates } from '../api/bids.ts'
import type { CarDetail } from '../api/cars.ts'
import { fetchComparison, type Comparison } from '../api/comparison.ts'
import { useLoad, type Loaded } from '../api/data.ts'
import { fetchExpenses, type ExpenseList } from '../api/expenses.ts'
import { fetchCarPhotos, type PhotoList } from '../api/files.ts'
import { fetchCarLoans, type LoanDetail } from '../api/loans.ts'
import { fetchOffers, fetchSaleToday, type OfferList } from '../api/offers.ts'
import { fetchResults, type Results } from '../api/results.ts'
import type { SaleAt } from '../api/sales.ts'
import { useTryingAgain } from '../components/focus.ts'
import { PURCHASED_STAGES, WORKING_STAGES, type Stage } from '../domain/stages.ts'

/**
 * What the top of the car page and the parts under it both show. The page asks for each of them
 * once, so an amount at the top is the same answer as the one in its part, and Try again in either
 * place loads it for both. What the stage has none of is not asked for, and has no data.
 */
export interface CarData {
  /** From bought to sold. */
  loans: Loaded<LoanDetail[]>
  /** In every stage. */
  photos: Loaded<PhotoList>
  /** Whether photos can be added: only when the API said so the last time it was asked. */
  canAddPhotos: boolean
  /** From bought to sold. */
  results: Loaded<Results>
  /** From bought to sold. */
  comparison: Loaded<Comparison>
  /** From bought to sold. */
  expenses: Loaded<ExpenseList>
  /** From bought to sold. */
  offers: Loaded<OfferList>
  /** A sale today at the asking price, or why there is none. From bought to listed, with a price. */
  saleAtAsking: Loaded<SaleAt | { refusal: string }>
  /** Only in bidding. They can be the user's defaults: see `saved`. */
  estimates: Loaded<SavedEstimates>
  /** The car's own max bid, by its saved estimates, or why there are no figures. Only in bidding. */
  atMaxBid: Loaded<AtBid | { refusal: string }>
}

/** Like useLoad, but asks nothing until it is wanted. */
function useLoadOf<T>(wanted: boolean, key: string, load: (signal: AbortSignal) => Promise<T>) {
  return useLoad<T | undefined>(wanted ? key : `no ${key}`, (signal) =>
    wanted ? load(signal) : Promise.resolve(undefined),
  ) as Loaded<T>
}

/** Before the car itself is there, everything about it is still loading. */
export function useCarData(car: CarDetail | undefined): CarData {
  const id = car?.id ?? 0
  const of = `of car ${String(id)}`
  const there = car !== undefined
  const bought = there && PURCHASED_STAGES.includes(car.stage)
  const working = there && (WORKING_STAGES as readonly Stage[]).includes(car.stage)
  const bidding = car?.stage === 'bidding'
  const asking = working ? car.asking_price_cents : null
  const maxBid = bidding ? car.max_bid_cents : null

  // The first two first: the page waits for them before it shows anything.
  const loans = useLoadOf(bought, `loans ${of}`, (signal) => fetchCarLoans(id, signal))
  const photos = useLoadOf(there, `photos ${of}`, (signal) => fetchCarPhotos(id, signal))
  const results = useLoadOf(bought, `results ${String(id)}`, (signal) => fetchResults(id, signal))
  const comparison = useLoadOf(bought, `comparison ${String(id)}`, (signal) =>
    fetchComparison(id, signal),
  )
  const expenses = useLoadOf(bought, `expenses ${of}`, (signal) => fetchExpenses(id, signal))
  const offers = useLoadOf(bought, `offers ${of}`, (signal) => fetchOffers(id, signal))
  const saleAtAsking = useLoadOf(
    asking !== null,
    `sale ${of} today at ${String(asking)}`,
    (signal) => fetchSaleToday(id, asking ?? 0, signal),
  )
  const estimates = useLoadOf(bidding, `bid estimates ${of}`, (signal) =>
    fetchEstimates(id, signal),
  )
  // Without saved estimates and their sale price there is no plan, and the API would only refuse.
  const plan = estimates.data
  const planned = plan !== undefined && plan.saved && plan.expected_sale_price_cents !== null
  const atMaxBid = useLoadOf(
    maxBid !== null && planned,
    `a bid on car ${String(id)} of ${String(maxBid)}`,
    (signal) => fetchAtBid(id, maxBid ?? 0, signal),
  )

  const photosAgain = useTryingAgain(photos)
  return {
    loans: there ? loans : { ...loans, loading: true },
    photos: there ? photos : { ...photos, loading: true },
    canAddPhotos: photos.error === null && !photosAgain && photos.data?.can_add === true,
    results,
    comparison,
    expenses,
    offers,
    saleAtAsking,
    estimates,
    atMaxBid,
  }
}

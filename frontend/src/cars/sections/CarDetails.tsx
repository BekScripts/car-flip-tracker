import type { ReactNode } from 'react'
import type { CarDetail } from '../../api/cars.ts'
import { Ledger, LedgerRow } from '../../components/Ledger.tsx'
import { isWebAddress } from '../../domain/cars.ts'
import { formatDate } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'

/**
 * Everything else known about the car, left out while empty. Paid and Sold for are in Cost so far
 * and Result, and what the top of the page says is not repeated here.
 */
export function CarDetails({ car }: { car: CarDetail }) {
  const money = (cents: number | null) => (cents === null ? null : formatMoney(cents))
  const date = (value: string | null) => (value === null ? null : formatDate(value))
  const atTheTop = car.stage === 'bidding' || car.stage === 'lost'
  const facts: [string, ReactNode][] = [
    ['Location', car.location],
    ['Body', car.body_type],
    ['Auction date', date(car.auction_date)],
    ['Max bid', atTheTop ? null : money(car.max_bid_cents)],
    ['Pickup deadline', date(car.pickup_deadline)],
    ['Link', car.link && <CarLink link={car.link} />],
    ['Bought on', date(car.purchase_date)],
    ['Asking', car.stage === 'listed' ? null : money(car.asking_price_cents)],
    ['Listed on', date(car.listed_date)],
    ['Listed at', car.listed_where],
    ['Buyer', car.buyer_name],
    ['Damage', car.damage_notes && <span className="note">{car.damage_notes}</span>],
  ]
  const shown = facts.filter(([, value]) => value !== null && value !== undefined && value !== '')
  if (shown.length === 0) return null
  return (
    <section className="section car-details" aria-labelledby="details-title">
      <h2 id="details-title">Details</h2>
      <Ledger>
        {shown.map(([label, value]) => (
          <LedgerRow key={label} label={label}>
            {value}
          </LedgerRow>
        ))}
      </Ledger>
    </section>
  )
}

/** The link is stored as typed, so only a web address becomes a link. */
function CarLink({ link }: { link: string }) {
  if (!isWebAddress(link)) return <span className="link-text">{link}</span>
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className="link-text">
      {link}
    </a>
  )
}

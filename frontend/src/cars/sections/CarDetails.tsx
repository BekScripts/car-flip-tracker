import type { CarDetail } from '../../api/cars.ts'
import { isWebAddress } from '../../domain/cars.ts'
import { formatDate } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'
import { Fact, Facts } from '../Facts.tsx'

/** Everything else known about the car. */
export function CarDetails({ car }: { car: CarDetail }) {
  const money = (cents: number | null) => (cents === null ? null : formatMoney(cents))
  const date = (value: string | null) => (value === null ? null : formatDate(value))
  return (
    <section className="section" aria-labelledby="details-title">
      <h2 id="details-title">Details</h2>
      <Facts>
        <Fact label="Body">{car.body_type}</Fact>
        <Fact label="Auction">{car.auction_source}</Fact>
        <Fact label="Lot">{car.lot_number}</Fact>
        <Fact label="Auction date">{date(car.auction_date)}</Fact>
        <Fact label="Max bid">{money(car.max_bid_cents)}</Fact>
        <Fact label="Link">{car.link && <CarLink link={car.link} />}</Fact>
        <Fact label="Paid">{money(car.purchase_price_cents)}</Fact>
        <Fact label="Bought on">{date(car.purchase_date)}</Fact>
        <Fact label="Asking">{money(car.asking_price_cents)}</Fact>
        <Fact label="Listed on">{date(car.listed_date)}</Fact>
        <Fact label="Listed at">{car.listed_where}</Fact>
        <Fact label="Sold for">{money(car.sale_price_cents)}</Fact>
        <Fact label="Sold on">{date(car.sale_date)}</Fact>
        <Fact label="Buyer">{car.buyer_name}</Fact>
        <Fact label="Went for">{money(car.lost_sold_for_cents)}</Fact>
        <Fact label="Damage">{car.damage_notes && <p className="note">{car.damage_notes}</p>}</Fact>
        <Fact label="Notes">{car.notes && <p className="note">{car.notes}</p>}</Fact>
      </Facts>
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

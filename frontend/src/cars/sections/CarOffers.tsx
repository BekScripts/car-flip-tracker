import { useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { CarDetail } from '../../api/cars.ts'
import type { Loaded } from '../../api/data.ts'
import type { Offer, OfferList } from '../../api/offers.ts'
import type { SaleAt } from '../../api/sales.ts'
import { Button } from '../../components/Button.tsx'
import { Day, Details } from '../../components/Details.tsx'
import { focusTitle, useFocusLater, useTryingAgain } from '../../components/focus.ts'
import { Profit } from '../../components/Profit.tsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/States.tsx'
import { WORKING_STAGES, type Stage } from '../../domain/stages.ts'
import { formatDate } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'
import { SaleSheet } from '../SaleSheet.tsx'
import { OfferSheet } from './OfferSheet.tsx'
import { callLink } from './phone.ts'
import { SalePrice } from './SalePrice.tsx'
import './CarOffers.css'

/**
 * What a sale would bring at any price, and what buyers offered, for a car from bought to listed.
 * Every figure is from the API. See "Offers" in docs/domain.md.
 */
export function CarOffers({ car, loaded, offers, saleAtAsking }: CarOffersProps) {
  if (!(WORKING_STAGES as readonly Stage[]).includes(car.stage)) return null
  return <OpenOffers car={car} loaded={loaded} offers={offers} saleAtAsking={saleAtAsking} />
}

interface CarOffersProps {
  car: CarDetail
  loaded: Loaded<CarDetail>
  offers: Loaded<OfferList>
  /** A sale today at the asking price, which the page loads. */
  saleAtAsking: Loaded<SaleAt | { refusal: string }>
}

/** The offers a sold car had, to read, correct and delete. Left out when it had none. */
export function SoldOffers({ car, offers }: { car: CarDetail; offers: Loaded<OfferList> }) {
  if (car.stage !== 'sold') return null
  return <PastOffers carId={car.id} offers={offers} />
}

/**
 * Which of the offers is being changed: from sending the change until the list is loaded again.
 * Meanwhile its row still has the old amount, so it can neither be opened nor accepted.
 */
function useChanging(offers: Loaded<OfferList>) {
  const [changed, setChanged] = useState<number | null>(null)
  return { changing: offers.loading ? changed : null, setChanged }
}

function OpenOffers({ car, loaded, offers, saleAtAsking }: CarOffersProps) {
  const { changing, setChanged } = useChanging(offers)
  const [open, setOpen] = useState<Offer | 'new' | null>(null)
  // The offer the sale form starts from.
  const [accepted, setAccepted] = useState<Offer | null>(null)
  // A deleted offer's row goes, so the focus goes to Add offer.
  const [addRef, focusAdd] = useFocusLater<HTMLButtonElement>()
  const close = () => {
    setOpen(null)
  }

  return (
    <OffersSection>
      <p className="offers-note">What a sale today would bring, without selling fees.</p>
      <SalePrice car={car} atAsking={saleAtAsking} />
      <Button
        ref={addRef}
        variant="secondary"
        icon="plus"
        onClick={() => {
          setOpen('new')
        }}
      >
        Add offer
      </Button>
      <LoadedOffers offers={offers}>
        {({ offers: list }) =>
          list.length === 0 ? (
            <EmptyState title="No offers yet">
              Add what a buyer offers, to compare the offers and to sell from one.
            </EmptyState>
          ) : (
            <OfferRows
              offers={list}
              changing={changing}
              onOpen={setOpen}
              onAccept={setAccepted}
            />
          )
        }
      </LoadedOffers>
      {open !== null && (
        <OfferSheet
          carId={car.id}
          edit={open === 'new' ? null : { id: open.id, offers }}
          sold={false}
          onSending={() => {
            setChanged(open === 'new' ? null : open.id)
          }}
          onClose={close}
          onDeleted={() => {
            close()
            focusAdd()
          }}
        />
      )}
      {accepted && (
        <SaleSheet
          loaded={loaded}
          accept={{ id: accepted.id, offers }}
          onClose={() => {
            setAccepted(null)
          }}
        />
      )}
    </OffersSection>
  )
}

function PastOffers({ carId, offers }: { carId: number; offers: Loaded<OfferList> }) {
  const { changing, setChanged } = useChanging(offers)
  const [open, setOpen] = useState<Offer | null>(null)
  const tryingAgain = useTryingAgain(offers)
  // Nothing while it loads for the first time, as there may be none. An open sheet stays.
  const none = !offers.data || offers.data.offers.length === 0
  if (none && offers.error === null && !tryingAgain && open === null) return null
  return (
    <OffersSection>
      <LoadedOffers offers={offers}>
        {({ offers: list }) =>
          list.length > 0 && <OfferRows offers={list} changing={changing} onOpen={setOpen} />
        }
      </LoadedOffers>
      {open && (
        <OfferSheet
          carId={carId}
          edit={{ id: open.id, offers }}
          sold
          onSending={() => {
            setChanged(open.id)
          }}
          onClose={() => {
            setOpen(null)
          }}
          onDeleted={() => {
            // The part goes with its last offer, and nothing here adds one.
            flushSync(() => {
              setOpen(null)
            })
            focusTitle()
          }}
        />
      )}
    </OffersSection>
  )
}

function OffersSection({ children }: { children: ReactNode }) {
  return (
    <section className="section" aria-labelledby="offers-title">
      <h2 id="offers-title">Offers</h2>
      {children}
    </section>
  )
}

/** The last list stays while it loads again after a save, but never beside an error. */
function LoadedOffers({
  offers,
  children,
}: {
  offers: Loaded<OfferList>
  children: (list: OfferList) => ReactNode
}) {
  const tryingAgain = useTryingAgain(offers)
  if (offers.error !== null) {
    return (
      <ErrorState title="Could not load the offers" message={offers.error} onRetry={offers.reload} />
    )
  }
  return offers.data === undefined || tryingAgain ? <LoadingState /> : children(offers.data)
}

function OfferRows({
  offers,
  changing,
  onOpen,
  onAccept,
}: {
  offers: Offer[]
  /** The offer whose row is not up to date yet. */
  changing: number | null
  onOpen: (offer: Offer) => void
  /** Not for a sold car. */
  onAccept?: (offer: Offer) => void
}) {
  // Safari drops the list role when the bullets are hidden, unless it is set.
  return (
    <ul className="offers" role="list">
      {offers.map((offer) => (
        <OfferRow
          key={offer.id}
          offer={offer}
          busy={offer.id === changing}
          onOpen={() => {
            onOpen(offer)
          }}
          onAccept={
            onAccept &&
            (() => {
              onAccept(offer)
            })
          }
        />
      ))}
    </ul>
  )
}

/** The amount with its profit, then the day, the buyer and the note. Call and Accept are under it. */
function OfferRow({
  offer,
  busy,
  onOpen,
  onAccept,
}: {
  offer: Offer
  busy: boolean
  onOpen: () => void
  onAccept?: () => void
}) {
  const { profit_cents: profit, with_payoff: paidOff, phone, buyer_name: buyer } = offer
  const amount = formatMoney(offer.amount_cents)
  return (
    <li className="offer">
      <button
        type="button"
        className="offer__open"
        aria-disabled={busy}
        onClick={() => {
          if (!busy) onOpen()
        }}
      >
        <span className="offer__figures">
          <span className="offer__amount">{amount}</span>{' '}
          {profit !== null && (
            <span className="offer__profit">
              <Profit cents={profit} word />
            </span>
          )}
        </span>
        {/* On a loan shared by several cars it can be a cent or two apart. Both are the API's. */}
        {paidOff !== null && paidOff.profit_cents !== profit && (
          <span className="offer__details">
            With this car’s loans paid off:{' '}
            <span className="offer__profit">
              <Profit cents={paidOff.profit_cents} word />
            </span>
          </span>
        )}
        <span className="offer__details">
          <Details parts={[<Day>{formatDate(offer.date)}</Day>, buyer]} />
        </span>
        {offer.note !== null && <span className="offer__note">{offer.note}</span>}
      </button>
      {(phone !== null || onAccept) && (
        <div className="offer__actions">
          {phone !== null && <Phone phone={phone} />}
          {onAccept && (
            <Button
              variant="secondary"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) onAccept()
              }}
            >
              Accept{' '}
              <span className="visually-hidden">
                the offer of {amount}
                {buyer !== null && ` from ${buyer}`}
              </span>
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

/** A link that calls, or only the text when there is no whole number in it. */
function Phone({ phone }: { phone: string }) {
  const link = callLink(phone)
  if (link === null) return <span className="offer__phone">{phone}</span>
  return (
    <a className="offer__phone offer__phone--call" href={link}>
      Call {phone}
    </a>
  )
}

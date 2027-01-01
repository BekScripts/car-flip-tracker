import { useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { calculateBid, fetchBidDefaults, saveEstimates, type BidDefaults } from '../api/bids.ts'
import { createCar, updateCar, type CarDetail } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { LoadedForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { carName, wholeNumber } from '../domain/cars.ts'
import { formatDollars } from '../format/money.ts'
import { BidCalculator, type BidFigures } from './BidCalculator.tsx'
import { draftOf, estimatesOf, type BidDraft } from './draft.ts'

const UNREADABLE = 'Some amounts cannot be read. Fix the ones marked above, then save.'

/** Work out the maximum bid for a car that is not saved yet, then save it if it is worth it. */
export default function BidPage() {
  const defaults = useLoad('bid defaults', fetchBidDefaults)
  return (
    <>
      <PageHeader title="Bid calculator" back={{ to: '/cars', label: 'Cars' }} />
      <LoadedForm result={defaults}>{(start) => <Calculator defaults={start} />}</LoadedForm>
    </>
  )
}

function Calculator({ defaults }: { defaults: BidDefaults }) {
  const [draft, setDraft] = useState(() => draftOf(defaults))
  return (
    // The look of this page hangs on this class, so a car's page keeps its own.
    <div className="bid-page">
      <BidCalculator draft={draft} onChange={setDraft}>
        {(figures) => <SaveAsCar draft={draft} figures={figures} />}
      </BidCalculator>
    </div>
  )
}

/**
 * Adds the car in bidding, with these estimates and the maximum bid. The maximum is worked out
 * again when saving, so it always belongs to the estimates on screen, even right after a change.
 */
function SaveAsCar({ draft, figures }: { draft: BidDraft; figures: BidFigures }) {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [year, setYear] = useState('')
  const [make, setMake] = useState('')
  const [model, setModel] = useState('')
  // When the car was added but its estimates were not, trying again only saves the estimates.
  const added = useRef<CarDetail | null>(null)

  async function submit() {
    if (figures.unreadable) throw new Error(UNREADABLE)
    const estimates = estimatesOf(draft)
    const maxBidCents = (await calculateBid(estimates, null)).max_bid?.max_bid_cents ?? null
    let car = added.current
    if (car === null) {
      car = await save(() =>
        createCar({
          year: wholeNumber(year) ?? '',
          make,
          model,
          stage: 'bidding',
          max_bid_cents: maxBidCents,
        }),
      )
    } else if (car.max_bid_cents !== maxBidCents) {
      // Added on an earlier try, and the estimates changed since.
      const id = car.id
      car = await save(() => updateCar(id, { max_bid_cents: maxBidCents }))
    }
    added.current = car
    const carId = car.id
    await save(() => saveEstimates(carId, estimates))
    navigate(`/cars/${String(car.id)}`)
    showToast(`Saved the ${carName(car)}`)
  }

  return (
    <section className="section" aria-labelledby="save-as-car-title">
      <h3 id="save-as-car-title" className="bid-calculator__heading">
        Save as a car
      </h3>
      <p className="note">
        It is added in bidding, with these estimates
        {figures.maxBid?.max_bid_cents != null &&
          ` and a max bid of ${formatDollars(figures.maxBid.max_bid_cents)}`}
        .
      </p>
      <Form onSubmit={submit}>
        <TextField
          label="Year"
          name="year"
          value={year}
          onChange={setYear}
          inputMode="numeric"
          required
        />
        <TextField label="Make" name="make" value={make} onChange={setMake} required />
        <TextField label="Model" name="model" value={model} onChange={setModel} required />
        <SubmitButton>Save as a car</SubmitButton>
      </Form>
    </section>
  )
}

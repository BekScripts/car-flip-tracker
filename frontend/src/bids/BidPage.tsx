import { useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { fetchBidDefaults, saveEstimates, type BidDefaults } from '../api/bids.ts'
import { createCar, type CarDetail } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { LoadedState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { carName, wholeNumber } from '../domain/cars.ts'
import { formatDollars } from '../format/money.ts'
import { BidCalculator } from './BidCalculator.tsx'
import { draftOf, estimatesOf, type BidDraft } from './draft.ts'

/** Work out the maximum bid for a car that is not saved yet, then save it if it is worth it. */
export default function BidPage() {
  const defaults = useLoad('bid defaults', fetchBidDefaults)
  return (
    <>
      <PageHeader title="Bid calculator" back={{ to: '/cars', label: 'Cars' }} />
      <LoadedState result={defaults}>{(data) => <Calculator defaults={data} />}</LoadedState>
    </>
  )
}

function Calculator({ defaults }: { defaults: BidDefaults }) {
  const [draft, setDraft] = useState(() => draftOf(defaults))
  return (
    <BidCalculator draft={draft} onChange={setDraft}>
      {(calculation) => (
        <SaveAsCar draft={draft} maxBidCents={calculation?.max_bid?.max_bid_cents ?? null} />
      )}
    </BidCalculator>
  )
}

/** Adds the car in bidding, with these estimates and the maximum bid. */
function SaveAsCar({ draft, maxBidCents }: { draft: BidDraft; maxBidCents: number | null }) {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [year, setYear] = useState('')
  const [make, setMake] = useState('')
  const [model, setModel] = useState('')
  // When the car was added but its estimates were not, trying again only saves the estimates.
  const added = useRef<CarDetail | null>(null)

  async function submit() {
    added.current ??= await save(() =>
      createCar({
        year: wholeNumber(year) ?? '',
        make,
        model,
        stage: 'bidding',
        max_bid_cents: maxBidCents,
      }),
    )
    const car = added.current
    await save(() => saveEstimates(car.id, estimatesOf(draft)))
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
        {maxBidCents !== null && ` and a max bid of ${formatDollars(maxBidCents)}`}.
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

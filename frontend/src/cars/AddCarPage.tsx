import { useState } from 'react'
import { useLocation } from 'wouter'
import { createCar } from '../api/cars.ts'
import { save } from '../api/data.ts'
import { Button } from '../components/Button.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import type { Stage } from '../domain/stages.ts'
import {
  BiddingFields,
  ListingFields,
  NameFields,
  PurchaseFields,
  SaleFields,
} from './carFields.tsx'
import { EMPTY_DRAFT, inputOf, useDraft, type CarDraft } from './draft.ts'
import './cars.css'

/** The stages a car can be added in, and what each one means. */
const STARTS: readonly {
  stage: Exclude<Stage, 'lost'>
  description: string
}[] = [
  { stage: 'bidding', description: 'Not won yet' },
  { stage: 'bought', description: 'Won or bought, still at the seller' },
  { stage: 'shipping', description: 'On its way' },
  { stage: 'repair', description: 'Here, being fixed' },
  { stage: 'listed', description: 'For sale' },
  { stage: 'sold', description: 'Already sold' },
]

/** The fields each stage asks for. Everything else can be added later. */
const FIELDS: Record<Exclude<Stage, 'lost'>, readonly (keyof CarDraft)[]> = {
  bidding: ['auction_date', 'max_bid_cents'],
  bought: ['purchase_price_cents', 'purchase_date'],
  shipping: ['purchase_price_cents', 'purchase_date'],
  repair: ['purchase_price_cents', 'purchase_date'],
  listed: ['purchase_price_cents', 'purchase_date', 'asking_price_cents', 'listed_date'],
  sold: ['purchase_price_cents', 'purchase_date', 'sale_price_cents', 'sale_date'],
}

export default function AddCarPage() {
  const [, navigate] = useLocation()
  const [stage, setStage] = useState<Exclude<Stage, 'lost'> | null>(null)
  // Kept when the stage changes, so going back a step loses nothing.
  const [draft, set] = useDraft(EMPTY_DRAFT)

  const back = { to: '/cars', label: 'Cars' }
  if (stage === null) {
    return (
      <>
        <PageHeader title="Add a car" back={back} />
        <section className="section car-form">
          <h2>Where is the car now?</h2>
          <List>
            {STARTS.map((start) => (
              <ListRow
                key={start.stage}
                title={<StageBadge stage={start.stage} />}
                subtitle={start.description}
                onClick={() => {
                  setStage(start.stage)
                }}
              />
            ))}
          </List>
        </section>
      </>
    )
  }

  const fields = FIELDS[stage]
  async function submit(chosen: Exclude<Stage, 'lost'>) {
    const input = inputOf(draft, ['year', 'make', 'model', ...fields])
    const car = await save(() => createCar({ ...input, stage: chosen }))
    navigate(`/cars/${String(car.id)}`, { replace: true })
  }

  return (
    <>
      <PageHeader title="Add a car" back={back} />
      <div className="car-form">
        <div className="stage-choice">
          <span>
            Where it is now: <StageBadge stage={stage} />
          </span>
          <Button
            variant="quiet"
            onClick={() => {
              setStage(null)
            }}
          >
            Change
          </Button>
        </div>
        <Form onSubmit={() => submit(stage)}>
          <NameFields draft={draft} set={set} />
          {stage === 'bidding' && <BiddingFields draft={draft} set={set} />}
          {stage !== 'bidding' && <PurchaseFields draft={draft} set={set} />}
          {stage === 'listed' && <ListingFields draft={draft} set={set} />}
          {stage === 'sold' && <SaleFields draft={draft} set={set} />}
          <SubmitButton>Add car</SubmitButton>
        </Form>
      </div>
    </>
  )
}

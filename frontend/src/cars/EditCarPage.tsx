import { useLocation } from 'wouter'
import { fetchCar, updateCar, type CarDetail, type TitleType } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { MoneyField, SelectField, TextAreaField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { useStillShown } from '../components/own-sheet.ts'
import { PageHeader } from '../components/PageHeader.tsx'
import { LoadedForm } from '../components/States.tsx'
import { carName, TITLE_TYPES } from '../domain/cars.ts'
import { PURCHASED_STAGES } from '../domain/stages.ts'
import {
  BiddingFields,
  ListingFields,
  NameFields,
  PickupField,
  PurchaseFields,
} from './carFields.tsx'
import { draftOf, inputOf, useDraft, type CarDraft, type TextKey } from './draft.ts'
import './cars.css'

const TITLE_OPTIONS = (Object.keys(TITLE_TYPES) as TitleType[]).map((value) => ({
  value,
  label: TITLE_TYPES[value],
}))

/** Sent with every edit. The purchase, listing and lost price only where the stage has them. */
const ALWAYS: readonly (keyof CarDraft)[] = [
  'year',
  'make',
  'model',
  'trim',
  'vin',
  'color',
  'mileage',
  'body_type',
  'title_type',
  'auction_source',
  'lot_number',
  'location',
  'link',
  'auction_date',
  'max_bid_cents',
  'pickup_deadline',
  'damage_notes',
  'notes',
]

export default function EditCarPage({ params }: { params: Record<string, string | undefined> }) {
  const id = params.id ?? ''
  const car = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
  return (
    <>
      <PageHeader title="Edit car" back={{ to: `/cars/${id}`, label: 'Car' }} />
      <div className="car-form">
        <LoadedForm key={id} result={car}>
          {(start) => <EditCarForm car={start} />}
        </LoadedForm>
      </div>
    </>
  )
}

function EditCarForm({ car }: { car: CarDetail }) {
  const [, navigate] = useLocation()
  const stillShown = useStillShown()
  // Starts from the car as it loaded. Reloads after saving do not replace what is being typed.
  const [draft, set] = useDraft(() => draftOf(car))
  const bought = PURCHASED_STAGES.includes(car.stage)
  const text = (field: TextKey) => ({
    name: field,
    value: draft[field],
    onChange: (value: string) => {
      set(field, value)
    },
  })

  async function submit() {
    const fields = [
      ...ALWAYS,
      ...(bought
        ? ([
            'purchase_price_cents',
            'purchase_date',
            'asking_price_cents',
            'listed_date',
            'listed_where',
          ] as const)
        : []),
      ...(car.stage === 'lost' ? (['lost_sold_for_cents'] as const) : []),
    ]
    await save(() => updateCar(car.id, inputOf(draft, fields)))
    // Left while it saves, wherever the owner went by now stays.
    if (stillShown()) navigate(`/cars/${String(car.id)}`, { replace: true })
  }

  return (
    <Form onSubmit={submit}>
      <h2>{carName(car)}</h2>
      <NameFields draft={draft} set={set} />
      <TextField label="Trim" {...text('trim')} autoCapitalize="words" autoComplete="off" />
      <TextField
        label="VIN"
        {...text('vin')}
        autoCapitalize="characters"
        autoComplete="off"
        maxLength={20}
      />
      <TextField label="Color" {...text('color')} autoComplete="off" />
      <TextField label="Mileage" {...text('mileage')} inputMode="numeric" autoComplete="off" />
      <TextField label="Body type" {...text('body_type')} placeholder="Sedan" autoComplete="off" />
      <SelectField
        label="Title"
        name="title_type"
        value={draft.title_type}
        onChange={(value) => {
          set('title_type', value)
        }}
        options={TITLE_OPTIONS}
      />

      <h2>Auction</h2>
      <TextField label="Auction" {...text('auction_source')} placeholder="Copart" />
      <TextField label="Lot number" {...text('lot_number')} autoComplete="off" />
      <TextField label="Location" {...text('location')} />
      <TextField
        label="Link"
        {...text('link')}
        inputMode="url"
        autoCapitalize="none"
        autoComplete="off"
      />
      <BiddingFields draft={draft} set={set} />
      <PickupField draft={draft} set={set} />

      {bought && (
        <>
          <h2>Purchase and listing</h2>
          <PurchaseFields draft={draft} set={set} />
          <ListingFields draft={draft} set={set} />
          <TextField
            label="Listed at"
            {...text('listed_where')}
            placeholder="Facebook Marketplace"
          />
        </>
      )}

      {car.stage === 'lost' && (
        <MoneyField
          label="What it sold for"
          name="lost_sold_for_cents"
          value={draft.lost_sold_for_cents}
          onChange={(value) => {
            set('lost_sold_for_cents', value)
          }}
        />
      )}

      <h2>Notes</h2>
      <TextAreaField label="Damage" {...text('damage_notes')} />
      <TextAreaField label="Notes" {...text('notes')} />
      <SubmitButton>Save</SubmitButton>
    </Form>
  )
}

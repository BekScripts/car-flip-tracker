import { DateField, MoneyField, TextField } from '../components/fields.tsx'
import type { CarDraft, SetDraft } from './draft.ts'

interface GroupProps {
  draft: CarDraft
  set: SetDraft
}

/** Year, make and model: all a car needs. */
export function NameFields({ draft, set }: GroupProps) {
  return (
    <>
      <TextField
        label="Year"
        name="year"
        value={draft.year}
        onChange={(value) => {
          set('year', value)
        }}
        inputMode="numeric"
        maxLength={4}
        autoComplete="off"
        required
      />
      <TextField
        label="Make"
        name="make"
        value={draft.make}
        onChange={(value) => {
          set('make', value)
        }}
        autoCapitalize="words"
        autoComplete="off"
        placeholder="Toyota"
        required
      />
      <TextField
        label="Model"
        name="model"
        value={draft.model}
        onChange={(value) => {
          set('model', value)
        }}
        autoCapitalize="words"
        autoComplete="off"
        placeholder="Camry"
        required
      />
    </>
  )
}

export function BiddingFields({ draft, set }: GroupProps) {
  return (
    <>
      <DateField
        label="Auction date"
        name="auction_date"
        value={draft.auction_date}
        onChange={(value) => {
          set('auction_date', value)
        }}
      />
      <MoneyField
        label="Max bid"
        name="max_bid_cents"
        hint="The most you will bid"
        value={draft.max_bid_cents}
        onChange={(value) => {
          set('max_bid_cents', value)
        }}
      />
    </>
  )
}

/** Optional, in any stage. A bought car is on Home from 3 days before it. */
export function PickupField({ draft, set }: GroupProps) {
  return (
    <DateField
      label="Pickup deadline"
      name="pickup_deadline"
      hint="The last day to pick the car up"
      value={draft.pickup_deadline}
      onChange={(value) => {
        set('pickup_deadline', value)
      }}
    />
  )
}

export function PurchaseFields({ draft, set }: GroupProps) {
  return (
    <>
      <MoneyField
        label="Purchase price"
        name="purchase_price_cents"
        hint="The winning bid, without fees"
        value={draft.purchase_price_cents}
        onChange={(value) => {
          set('purchase_price_cents', value)
        }}
        required
      />
      <DateField
        label="Purchase date"
        name="purchase_date"
        value={draft.purchase_date}
        onChange={(value) => {
          set('purchase_date', value)
        }}
        required
      />
    </>
  )
}

export function ListingFields({ draft, set }: GroupProps) {
  return (
    <>
      <MoneyField
        label="Asking price"
        name="asking_price_cents"
        value={draft.asking_price_cents}
        onChange={(value) => {
          set('asking_price_cents', value)
        }}
      />
      <DateField
        label="Listed date"
        name="listed_date"
        value={draft.listed_date}
        onChange={(value) => {
          set('listed_date', value)
        }}
      />
    </>
  )
}

export function SaleFields({ draft, set }: GroupProps) {
  return (
    <>
      <MoneyField
        label="Sale price"
        name="sale_price_cents"
        hint="Without sales tax and tag or title money collected for the state"
        value={draft.sale_price_cents}
        onChange={(value) => {
          set('sale_price_cents', value)
        }}
        required
      />
      <DateField
        label="Sale date"
        name="sale_date"
        value={draft.sale_date}
        onChange={(value) => {
          set('sale_date', value)
        }}
        required
      />
    </>
  )
}

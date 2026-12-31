import { useRef, useState } from 'react'
import { describeError } from '../../api/client.ts'
import { save } from '../../api/data.ts'
import {
  createOffer,
  deleteOffer,
  inputOf,
  updateOffer,
  type Offer,
  type OfferInput,
} from '../../api/offers.ts'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { DateField, MoneyField, TextAreaField, TextField } from '../../components/fields.tsx'
import { Form, SubmitButton } from '../../components/Form.tsx'
import { Sheet } from '../../components/Sheet.tsx'
import { ErrorState } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import { today } from '../../format/date.ts'
import { formatMoney } from '../../format/money.ts'

/** What is typed. Text stays as typed: the API trims it and blank means none. */
interface Draft extends OfferInput {
  buyer_name: string
  phone: string
  note: string
}

const draftOf = (offer: Offer | null): Draft => ({
  amount_cents: offer?.amount_cents ?? null,
  date: offer?.date ?? today(),
  buyer_name: offer?.buyer_name ?? '',
  phone: offer?.phone ?? '',
  note: offer?.note ?? '',
})

interface OfferSheetProps {
  carId: number
  /** Null to add one. */
  offer: Offer | null
  /** A sold car takes no new offers, so a deleted one cannot be added back. */
  sold: boolean
  /** Just before a change to this offer is sent. */
  onSending: () => void
  onClose: () => void
  /** Closes the sheet once the offer is deleted. Its row goes, so the focus needs a new place. */
  onDeleted: () => void
}

/** Add an offer, or change or delete one. No message names the buyer. */
export function OfferSheet({
  carId,
  offer,
  sold,
  onSending,
  onClose,
  onDeleted,
}: OfferSheetProps) {
  const showToast = useToast()
  const [draft, setDraft] = useState(() => draftOf(offer))
  const set = <K extends keyof Draft>(field: K) => (value: Draft[K]) => {
    setDraft((previous) => ({ ...previous, [field]: value }))
  }

  async function submit() {
    onSending()
    const saved = await save(() =>
      offer === null ? createOffer(carId, draft) : updateOffer(offer.id, draft),
    )
    onClose()
    const amount = formatMoney(saved.amount_cents)
    showToast(offer === null ? `Added the offer of ${amount}` : `Saved the offer of ${amount}`)
  }

  return (
    <Sheet title={offer === null ? 'Add offer' : 'Edit offer'} onClose={onClose}>
      <Form onSubmit={submit}>
        <MoneyField
          label="Offer"
          name="amount_cents"
          value={draft.amount_cents}
          onChange={set('amount_cents')}
          autoFocus={offer === null}
          required
        />
        <TextField
          label="Buyer"
          name="buyer_name"
          value={draft.buyer_name}
          onChange={set('buyer_name')}
          autoComplete="off"
          autoCapitalize="words"
        />
        <TextField
          label="Phone"
          name="phone"
          value={draft.phone}
          onChange={set('phone')}
          autoComplete="off"
          inputMode="tel"
        />
        <DateField
          label="Date"
          name="date"
          value={draft.date}
          onChange={set('date')}
          max={today()}
          required
        />
        <TextAreaField label="Note" name="note" value={draft.note} onChange={set('note')} />
        <SubmitButton>Save</SubmitButton>
      </Form>
      {offer !== null &&
        (sold ? (
          <DeleteForGood offer={offer} onSending={onSending} onDeleted={onDeleted} />
        ) : (
          <DeleteWithUndo
            carId={carId}
            offer={offer}
            onSending={onSending}
            onDeleted={onDeleted}
          />
        ))}
    </Sheet>
  )
}

const deletedMessage = (offer: Offer) => `Deleted the offer of ${formatMoney(offer.amount_cents)}`

/** Deletes right away, with Undo in the toast instead of a question first. */
function DeleteWithUndo({
  carId,
  offer,
  onSending,
  onDeleted,
}: {
  carId: number
  offer: Offer
  onSending: () => void
  onDeleted: () => void
}) {
  const showToast = useToast()
  const [busy, setBusy] = useState(false)
  // Set at once, so a second press in the same moment sends nothing either.
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError(null)
    onSending()
    let deleted: Offer
    try {
      deleted = await save(() => deleteOffer(offer.id))
    } catch (caught) {
      setError(describeError(caught))
      sending.current = false
      setBusy(false)
      return
    }
    onDeleted()
    showToast(deletedMessage(deleted), {
      onUndo: async () => {
        await save(() => createOffer(carId, inputOf(deleted)))
      },
    })
  }

  return (
    <>
      {error !== null && <ErrorState title="Not deleted" message={error} />}
      {/* Never disabled, so it keeps the focus when deleting fails. */}
      <Button variant="danger" aria-disabled={busy} onClick={() => void remove()}>
        Delete offer
      </Button>
    </>
  )
}

/** Asks first, because the API takes no new offer for a sold car, so Undo would always fail. */
function DeleteForGood({
  offer,
  onSending,
  onDeleted,
}: {
  offer: Offer
  onSending: () => void
  onDeleted: () => void
}) {
  const showToast = useToast()
  const [asking, setAsking] = useState(false)
  return (
    <>
      <Button
        variant="danger"
        onClick={() => {
          setAsking(true)
        }}
      >
        Delete offer
      </Button>
      {asking && (
        <ConfirmDialog
          title="Delete this offer?"
          confirmLabel="Delete offer"
          danger
          onCancel={() => {
            setAsking(false)
          }}
          onConfirm={async () => {
            onSending()
            const deleted = await save(() => deleteOffer(offer.id))
            onDeleted()
            showToast(deletedMessage(deleted))
          }}
        >
          <p>
            The offer of {formatMoney(offer.amount_cents)} is deleted. A sold car takes no new offers,
            so this cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </>
  )
}

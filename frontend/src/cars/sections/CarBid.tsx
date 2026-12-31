import { useRef, useState } from 'react'
import { fetchEstimates, saveEstimates, type SavedEstimates } from '../../api/bids.ts'
import { updateCar, type CarDetail } from '../../api/cars.ts'
import { describeError } from '../../api/client.ts'
import { save, useLoad } from '../../api/data.ts'
import { BidCalculator } from '../../bids/BidCalculator.tsx'
import { draftOf, estimatesOf } from '../../bids/draft.ts'
import { Button } from '../../components/Button.tsx'
import { LoadedForm } from '../../components/States.tsx'
import { useToast } from '../../components/toast.ts'
import { formatDollars } from '../../format/money.ts'

/** The maximum bid while bidding, and the estimates behind it. */
export function CarBid({ car }: { car: CarDetail }) {
  if (car.stage !== 'bidding') return null
  return <BidSection car={car} />
}

function BidSection({ car }: { car: CarDetail }) {
  const estimates = useLoad(`bid estimates of car ${String(car.id)}`, (signal) =>
    fetchEstimates(car.id, signal),
  )
  return (
    <section className="section" aria-labelledby="bid-title">
      <h2 id="bid-title">Bid</h2>
      <LoadedForm result={estimates}>
        {(start) => (
          <CarBidCalculator
            car={car}
            start={start}
            everSaved={(estimates.data ?? start).saved}
          />
        )}
      </LoadedForm>
    </section>
  )
}

/** Changes show at once, and are kept only when saved. Unreadable amounts are never saved. */
function CarBidCalculator({
  car,
  start,
  everSaved,
}: {
  car: CarDetail
  start: SavedEstimates
  everSaved: boolean
}) {
  const showToast = useToast()
  const [draft, setDraft] = useState(() => draftOf(start))
  const [busy, setBusy] = useState(false)
  // Set at once, so a second press in the same moment sends nothing either.
  const sending = useRef(false)

  async function run(change: () => Promise<unknown>, done: string) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    try {
      await save(change)
      showToast(done)
    } catch (error) {
      showToast(`Not saved. ${describeError(error)}`)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <BidCalculator draft={draft} onChange={setDraft}>
      {(figures) => {
        // Only a maximum worked out for the estimates on screen, never one from before a change.
        const max = figures.maxBid?.max_bid_cents ?? null
        return (
          <>
            {!everSaved && (
              <p className="note">Started from your default fees and target. Not saved yet.</p>
            )}
            {figures.unreadable && (
              <p className="note">Some amounts cannot be read. Fix them to save.</p>
            )}
            {/*
              "I won it" is the main button of the car page. Busy, these are never disabled, so
              they keep the focus when saving fails.
            */}
            <Button
              variant="secondary"
              disabled={figures.unreadable}
              aria-disabled={busy}
              onClick={() =>
                void run(() => saveEstimates(car.id, estimatesOf(draft)), 'Saved the estimates')
              }
            >
              Save estimates
            </Button>
            {max !== null && max !== car.max_bid_cents && (
              <>
                {car.max_bid_cents !== null && (
                  <p className="note">
                    The max bid saved on this car is {formatDollars(car.max_bid_cents)}.
                  </p>
                )}
                <Button
                  variant="secondary"
                  aria-disabled={busy}
                  onClick={() =>
                    void run(
                      () => updateCar(car.id, { max_bid_cents: max }),
                      `Max bid set to ${formatDollars(max)}`,
                    )
                  }
                >
                  Use {formatDollars(max)} as the car’s max bid
                </Button>
              </>
            )}
          </>
        )
      }}
    </BidCalculator>
  )
}

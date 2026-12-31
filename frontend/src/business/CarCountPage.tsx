import { useEffect, useId, useRef, useState } from 'react'
import { describeError } from '../api/client.ts'
import { save, useLoad, type Loaded } from '../api/data.ts'
import {
  deleteDealerLicense,
  fetchDealerCount,
  fetchDealerLicense,
  saveDealerLicense,
  type CountedCar,
  type CountedRecord,
  type DealerCount,
  type DealerLicense,
  type DealerLicenseInput,
} from '../api/dealer.ts'
import { Button } from '../components/Button.tsx'
import { Day, Details } from '../components/Details.tsx'
import { DateField, TextField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { Ledger, LedgerRow } from '../components/Ledger.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { formatDate } from '../format/date.ts'
import './business.css'

const STATUTE_URL = 'https://m.flsenate.gov/Statutes/320.27'

/** A saved license, with both of its parts. */
interface License {
  number: string
  expiry_date: string
}

/**
 * The different cars bought or sold in the last 12 months, what the law says, and the dealer
 * license. Only facts from the API: the count looks the same whatever it is, and nothing here says
 * what a license means for it.
 */
export default function CarCountPage() {
  const count = useLoad('dealer count', fetchDealerCount)
  const license = useLoad('dealer license', fetchDealerLicense)
  const [open, setOpen] = useState<License | 'new' | null>(null)
  const actionId = useId()
  const opener = useReturnFocus(open !== null, license.loading, actionId)

  const openSheet = (shown: License | 'new') => {
    opener.remember()
    setOpen(shown)
  }

  return (
    <div className="car-count">
      <PageHeader title="Car count" back={{ to: '/business', label: 'Business' }} />
      {count.error !== null && (
        <ErrorState
          title="Could not load the car count"
          message={count.error}
          onRetry={count.reload}
        />
      )}
      {count.data ? <Counted data={count.data} /> : count.error === null && <LoadingState />}
      <Law />
      <LicenseSection license={license} actionId={actionId} onOpen={openSheet} />
      {open && (
        <LicenseSheet
          license={open === 'new' ? undefined : open}
          onClose={() => {
            setOpen(null)
          }}
        />
      )}
    </div>
  )
}

/**
 * The sheet gives the focus back to the button that opened it. When saving or removing took that
 * button away, the focus goes to the license's button in its place once the license has loaded.
 */
function useReturnFocus(sheetOpen: boolean, loading: boolean, actionId: string) {
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const element = opener.current
    if (sheetOpen || loading || element === null) return
    opener.current = null
    const focused = document.activeElement
    const lost = focused === null || focused === document.body || !focused.isConnected
    if (!lost) return
    if (element.isConnected) element.focus()
    else document.getElementById(actionId)?.focus()
  })
  return {
    remember() {
      const focused = document.activeElement
      opener.current = focused instanceof HTMLElement && focused !== document.body ? focused : null
    },
  }
}

/** The count, then each car it counts. */
function Counted({ data }: { data: DealerCount }) {
  return (
    <>
      <dl className="figure">
        <dt>Different cars bought or sold in the last 12 months</dt>
        <dd className="figure__value">{String(data.count)}</dd>
        <dd className="figure__note">
          From <Day>{formatDate(data.first_day)}</Day> to <Day>{formatDate(data.today)}</Day>,
          both included.
        </dd>
      </dl>
      <section className="section" aria-labelledby="counted-title">
        <h2 id="counted-title">Cars counted</h2>
        {data.cars.length === 0 ? (
          <EmptyState title="No cars bought or sold in the last 12 months" />
        ) : (
          <List>
            {data.cars.map((car) => (
              <CountedCarRows key={car.records[0]?.id} car={car} data={data} />
            ))}
          </List>
        )}
      </section>
    </>
  )
}

/** A car with one record is one row. A car bought again keeps its records together. */
function CountedCarRows({ car, data }: { car: CountedCar; data: DealerCount }) {
  const [only] = car.records
  if (car.records.length === 1 && only) return <RecordRow record={only} data={data} />
  const labelId = `counted-${String(only?.id)}`
  return (
    <li className="car-count__car">
      <p id={labelId} className="car-count__vin">
        VIN <span className="car-count__vin-number">{car.vin}</span>, one car, counted once
      </p>
      <ul className="car-count__records" role="list" aria-labelledby={labelId}>
        {car.records.map((record) => (
          <RecordRow key={record.id} record={record} data={data} />
        ))}
      </ul>
    </li>
  )
}

function RecordRow({ record, data }: { record: CountedRecord; data: DealerCount }) {
  return (
    <ListRow
      to={`/cars/${String(record.id)}`}
      title={record.name}
      subtitle={
        <Details
          parts={[
            record.purchase_date !== null && (
              <RecordDate
                word="Bought"
                date={record.purchase_date}
                inPeriod={record.purchase_in_period}
                data={data}
              />
            ),
            record.sale_date !== null && (
              <RecordDate
                word="Sold"
                date={record.sale_date}
                inPeriod={record.sale_in_period}
                data={data}
              />
            ),
          ]}
        />
      }
    />
  )
}

/** "Bought Mar 3, 2026", and where a date outside the 12 months is. */
function RecordDate({
  word,
  date,
  inPeriod,
  data,
}: {
  word: string
  date: string
  inPeriod: boolean
  data: DealerCount
}) {
  let where = ''
  if (!inPeriod) where = date < data.first_day ? ', before the 12 months' : ', after today'
  return (
    <>
      {word} <Day>{formatDate(date)}</Day>
      {where}
    </>
  )
}

/** Exactly what the statute says about the count, as information. */
function Law() {
  return (
    <section className="section" aria-labelledby="law-title">
      <h2 id="law-title">What the law says</h2>
      <p className="account">
        Florida Statute 320.27 presumes that someone who buys, sells or deals in three or more
        motor vehicles in any 12 months is in the business of a dealer. It says the same about
        offering three or more for sale, and it has exceptions. The app only counts cars bought or
        sold. This is information, not legal advice.
      </p>
      <a className="car-count__link" href={STATUTE_URL} target="_blank" rel="noopener noreferrer">
        Florida Statute 320.27
      </a>
    </section>
  )
}

/** The license's number and expiry date with Edit, or a button to add one. */
function LicenseSection({
  license,
  actionId,
  onOpen,
}: {
  license: Loaded<DealerLicense>
  actionId: string
  onOpen: (license: License | 'new') => void
}) {
  const { data, error, reload } = license
  const saved = data && savedLicense(data)
  return (
    <section className="section" aria-labelledby="license-title">
      <h2 id="license-title">Dealer license</h2>
      {error !== null && (
        <ErrorState title="Could not load the dealer license" message={error} onRetry={reload} />
      )}
      {data === undefined && error === null && <LoadingState />}
      {saved && (
        <>
          <Ledger>
            <LedgerRow label="Number">{saved.number}</LedgerRow>
            <LedgerRow label="Expiry date">{formatDate(saved.expiry_date)}</LedgerRow>
          </Ledger>
          <Button
            key="edit"
            id={actionId}
            variant="secondary"
            icon="edit"
            onClick={() => {
              onOpen(saved)
            }}
          >
            Edit
          </Button>
        </>
      )}
      {data && !saved && (
        <Button
          key="add"
          id={actionId}
          variant="secondary"
          icon="plus"
          onClick={() => {
            onOpen('new')
          }}
        >
          Add a dealer license
        </Button>
      )}
    </section>
  )
}

function savedLicense({ number, expiry_date }: DealerLicense): License | null {
  return number === null || expiry_date === null ? null : { number, expiry_date }
}

/** Add the license, or change or remove it. */
function LicenseSheet({ license, onClose }: { license?: License; onClose: () => void }) {
  const showToast = useToast()
  const [draft, setDraft] = useState<DealerLicenseInput>(
    license ?? { number: '', expiry_date: null },
  )

  async function submit() {
    await save(() => saveDealerLicense(draft))
    onClose()
    showToast('Saved the dealer license')
  }

  return (
    <Sheet title={license ? 'Edit dealer license' : 'Add a dealer license'} onClose={onClose}>
      <Form onSubmit={submit}>
        <TextField
          label="Number"
          name="number"
          value={draft.number}
          onChange={(number) => {
            setDraft((previous) => ({ ...previous, number }))
          }}
          autoCapitalize="characters"
          autoComplete="off"
          required
        />
        <DateField
          label="Expiry date"
          name="expiry_date"
          value={draft.expiry_date}
          onChange={(expiry_date) => {
            setDraft((previous) => ({ ...previous, expiry_date }))
          }}
          required
        />
        <SubmitButton>Save</SubmitButton>
      </Form>
      {license && <RemoveLicense license={license} onRemoved={onClose} />}
    </Sheet>
  )
}

/** Removes right away, with Undo in the toast instead of a question first. */
function RemoveLicense({ license, onRemoved }: { license: License; onRemoved: () => void }) {
  const showToast = useToast()
  // Set at once, so a second press in the same moment sends nothing.
  const busy = useRef(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    if (busy.current) return
    busy.current = true
    setRemoving(true)
    setError(null)
    try {
      await save(deleteDealerLicense)
    } catch (caught) {
      setError(describeError(caught))
      busy.current = false
      setRemoving(false)
      return
    }
    onRemoved()
    showToast('Removed the dealer license', {
      onUndo: async () => {
        await save(() => saveDealerLicense(license))
      },
    })
  }

  return (
    <>
      {error !== null && <ErrorState title="Not removed" message={error} />}
      {/* Never disabled, so it keeps the focus when removing fails. */}
      <Button variant="danger" aria-disabled={removing} onClick={() => void remove()}>
        Remove dealer license
      </Button>
    </>
  )
}

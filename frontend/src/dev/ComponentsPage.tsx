import { useState, type ReactNode } from 'react'
import type { Loaded } from '../api/data.ts'
import { ApiError } from '../api/client.ts'
import { AlertRow } from '../components/AlertRow.tsx'
import { Bars } from '../components/Bars.tsx'
import { Button, ButtonLink } from '../components/Button.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { Day, Details } from '../components/Details.tsx'
import {
  CheckboxField,
  DateField,
  MoneyField,
  PercentField,
  SelectField,
  TextAreaField,
  TextField,
} from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { Icon } from '../components/Icon.tsx'
import { ICONS, type IconName } from '../components/icons.ts'
import { Ledger, LedgerRow } from '../components/Ledger.tsx'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Profit } from '../components/Profit.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import { Figure, Stat, StatGroup } from '../components/Stat.tsx'
import {
  EmptyState,
  ErrorState,
  LoadedState,
  LoadingState,
  SheetWaiting,
} from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { ZeroBars } from '../components/ZeroBars.tsx'
import { PhotoGrid } from '../cars/PhotoGrid.tsx'
import { STAGES, type Stage } from '../domain/stages.ts'
import { FilePicker } from '../files/FilePicker.tsx'
import { FileRows } from '../files/FileRows.tsx'
import { PhotoSheet } from '../files/PhotoSheet.tsx'
import type { Place, Upload } from '../files/uploads.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
import { TABS } from '../screens.ts'
import { COLOR_TOKENS, TYPE_SIZES } from './tokens.ts'

const stages = Object.keys(STAGES) as Stage[]
const stageOptions = stages.map((stage) => ({ value: stage, label: STAGES[stage] }))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Every shared component, with made-up data. Only in the development build. */
export default function ComponentsPage() {
  return (
    <>
      <PageHeader
        title="Components"
        back={{ to: '/more', label: 'More' }}
        action={<Button>Add</Button>}
      />

      <Example title="Tokens">
        <ul
          aria-label="Colors"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(9rem, 1fr))',
            gap: '0.5rem',
            margin: 0,
            padding: 0,
            listStyle: 'none',
          }}
        >
          {COLOR_TOKENS.map((token) => (
            <li key={token} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span
                style={{
                  flex: 'none',
                  width: '2rem',
                  height: '2rem',
                  border: '1px solid var(--hairline)',
                  borderRadius: 'var(--radius-control)',
                  background: `var(--${token})`,
                }}
              />
              <code style={{ fontSize: 'var(--font-size-detail)', overflowWrap: 'anywhere' }}>
                --{token}
              </code>
            </li>
          ))}
        </ul>
        <ul aria-label="Type sizes" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {TYPE_SIZES.map(({ token, use }) => (
            <li key={token} style={{ fontSize: `var(--${token})`, overflowWrap: 'anywhere' }}>
              {use}
            </li>
          ))}
        </ul>
      </Example>

      <Example title="Icons">
        <ul aria-label="Icons" style={iconGrid}>
          {TABS.map(({ label, icon }) => (
            <li key={label} style={iconCell}>
              <Icon path={icon} />
              {label} tab
            </li>
          ))}
          {(Object.keys(ICONS) as IconName[]).map((name) => (
            <li key={name} style={iconCell}>
              <Icon name={name} />
              {name}
            </li>
          ))}
        </ul>
      </Example>

      <Example title="Figure">
        <Figure label="Money tied up" cents={2794750} note="Your own cash in 3 unsold cars" />
        <Figure label="A loss" cents={-65000} />
        <Figure label="The largest amount, on one line from 320px" cents={-999999999} />
      </Example>

      <Example title="Stats">
        <StatGroup>
          <Stat label="Money tied up" value={formatMoney(1845050)} note="In 3 cars" />
          <Stat label="Average days held" value="41" />
          <Stat label="Profit" value={<Profit cents={215075} />} />
          <Stat label="Loss" value={<Profit cents={-30000} />} />
          <Stat label="A very large amount" value={formatMoney(123456789012)} />
        </StatGroup>
        <Stat label="A stat on its own" value={formatMoney(1234567)} note="Stays a panel" />
      </Example>

      <Example title="Ledger">
        <Ledger total={{ label: 'Total cost so far', value: formatMoney(123657289) }}>
          <LedgerRow label="Purchase price">{formatMoney(123456789)}</LedgerRow>
          <LedgerRow label="Shipping">{formatMoney(65000)}</LedgerRow>
          <LedgerRow label="Refunds, including parts sold off the car">
            {formatMoney(-4500)}
          </LedgerRow>
          <LedgerRow label="Left out, because it has no value">{null}</LedgerRow>
          <LedgerRow label="Loan cost">{formatMoney(140000)}</LedgerRow>
        </Ledger>
        <Ledger>
          <LedgerRow label="Result">
            <Profit cents={-65000} word />
          </LedgerRow>
          <LedgerRow label="Return">{formatPercent(-812)}</LedgerRow>
        </Ledger>
      </Example>

      <Example title="Alert row">
        <AlertRow
          to="/dev/components"
          title="Overdue loan payment"
          detail="Westlake Floor Plan"
          amount={formatMoney(213238)}
        />
        <AlertRow
          to="/dev/components"
          title="Overdue loan payment"
          detail="A lender with a very long name, for 2016 Ford F-150 SuperCrew Lariat"
          amount={formatMoney(123456789)}
        />
      </Example>

      <Example title="Profit">
        <p style={{ margin: 0 }}>
          <Profit cents={283500} /> · <Profit cents={-65000} /> · <Profit cents={0} />
        </p>
        <p style={{ margin: 0 }}>
          <Profit cents={283500} word /> · <Profit cents={-65000} word /> ·{' '}
          <Profit cents={0} word />
        </p>
      </Example>

      <Example title="Bars">
        <Bars
          bars={[
            { label: 'Shipping', value: 65000, text: formatMoney(65000) },
            { label: 'Parts', value: 124550, text: formatMoney(124550) },
            { label: 'Detailing', value: 15000, text: formatMoney(15000) },
            { label: 'Other, with more refunded than spent', value: -2500, text: formatMoney(-2500) },
          ]}
        />
      </Example>

      <Example title="Bars from a zero line">
        <ZeroBars
          bars={[
            {
              label: 'Jan',
              value: 283500,
              text: <Profit cents={283500} word />,
              details: 'What it is made up of goes under the bar',
            },
            { label: 'Feb', value: -65000, text: <Profit cents={-65000} word /> },
            { label: 'Mar', value: 0, text: <Profit cents={0} /> },
            { label: 'Apr', value: 100, text: <Profit cents={100} word /> },
          ]}
        />
      </Example>

      <Example title="List">
        <List>
          <ListRow
            to="/dev/components"
            title="2016 Toyota Camry"
            subtitle="12 days in this stage"
            value={formatMoney(620000)}
            note={<StageBadge stage="repair" />}
          />
          <ListRow
            to="/dev/components"
            title="2016 Ford F-150 SuperCrew Lariat 4x4 5.5 ft Box FX4 Off-Road Sport Appearance Package, which opens the car and keeps to two lines"
            subtitle={
              <>
                <StageBadge stage="listed" /> 3 days in this stage
              </>
            }
            valueLabel="Asking"
            value={formatMoney(135000000)}
          />
          <ListRow
            onClick={() => undefined}
            title="2014 Ford F-150 SuperCrew Lariat with a very long name that has to wrap"
            subtitle={
              <Details
                parts={['Sold', <Day>{formatDate('2026-12-29')}</Day>, 'a date never breaks']}
              />
            }
            value={<Profit cents={-30000} />}
            note={<StageBadge stage="sold" />}
          />
          <ListRow title="Loan rate" subtitle="Only information" value={formatPercent(725)} />
          <ListRow
            title="A note that opens nothing is never cut: the whole of it shows, however long, because there is nowhere else to read the rest of it."
            valueLabel="Paid"
            value={formatMoney(1234567)}
          />
        </List>
      </Example>

      <Example title="Stages">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          {stages.map((stage) => (
            <StageBadge key={stage} stage={stage} />
          ))}
        </div>
      </Example>

      <Example title="Buttons">
        <Button icon="plus">Primary</Button>
        <Button variant="secondary" icon="edit">
          Secondary
        </Button>
        <Button variant="quiet">Quiet</Button>
        <Button variant="danger">Danger, outside a confirmation</Button>
        <Button variant="danger-filled">Danger, the delete in a confirmation</Button>
        <Button disabled>Off until something is ready: disabled</Button>
        <Button aria-disabled>Saving… (busy: aria-disabled, so it keeps the focus)</Button>
        <ButtonLink to="/" variant="secondary">
          Link to Home
        </ButtonLink>
        <ButtonLink to="/bid" variant="quiet" icon="gavel">
          Bid calculator
        </ButtonLink>
      </Example>

      <Example title="Sheet, dialog and toast">
        <Overlays />
      </Example>

      <Example title="Form">
        <ExampleForm />
      </Example>

      <Example title="Photos and PDFs">
        <ExampleFiles />
      </Example>

      <Example title="Photos of a car">
        <ExamplePhotos />
      </Example>

      <Example title="States">
        <LoadingState />
        <EmptyState title="No cars yet" action={<Button>Add a car</Button>}>
          Add the first car you are bidding on.
        </EmptyState>
        <ErrorState
          title="Could not load"
          message="Could not reach the server. Check the connection."
          onRetry={() => undefined}
        />
        <LoadedState result={staleResult}>
          {(text) => <p style={{ margin: 0 }}>{text}</p>}
        </LoadedState>
      </Example>
    </>
  )
}

const staleResult: Loaded<string> = {
  data: 'Data that loaded before stays when loading it again fails.',
  error: 'The server did not respond in time.',
  loading: false,
  asOf: 0,
  reload: () => undefined,
}

const iconGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(9rem, 1fr))',
  gap: '0.5rem',
  margin: 0,
  padding: 0,
  listStyle: 'none',
} as const

const iconCell = { display: 'flex', alignItems: 'center', gap: '0.5rem' } as const

function Example({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

function Overlays() {
  const [open, setOpen] = useState<'sheet' | 'waiting' | 'confirm' | null>(null)
  const showToast = useToast()
  const close = () => {
    setOpen(null)
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen('sheet')
        }}
      >
        Open sheet
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen('confirm')
        }}
      >
        Open confirm dialog
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          showToast('Expense added')
        }}
      >
        Show toast
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          showToast('Expense deleted', {
            onUndo: async () => {
              await wait(300)
              throw new Error('This example always fails.')
            },
          })
        }}
      >
        Show toast with Undo
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          showToast(
            'Sale saved. $500.00 paid to Westlake Floor Plan after Dec 1, 2026 is now above the ' +
              'payoff and counts as loan cost. Check the sale date.',
            { stays: true },
          )
        }}
      >
        Show toast that stays
      </Button>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen('waiting')
        }}
      >
        Open sheet that waits
      </Button>
      {open === 'waiting' && (
        <Sheet title="Edit expense" onClose={close}>
          <SheetWaiting
            result={{ data: undefined, error: null, loading: true, asOf: 0, reload: close }}
          />
        </Sheet>
      )}
      {open === 'sheet' && (
        <Sheet title="Add expense" onClose={close}>
          <ExampleForm />
        </Sheet>
      )}
      {open === 'confirm' && (
        <ConfirmDialog
          title="Delete this car?"
          confirmLabel="Delete car"
          danger
          onCancel={close}
          onConfirm={async () => {
            await wait(600)
            close()
            showToast('Car deleted')
          }}
        >
          Its 4 expenses and its history are deleted too. This cannot be undone.
        </ConfirmDialog>
      )}
    </>
  )
}

/** Saving always fails, with the kind of answer the API gives. */
function ExampleForm() {
  const [amount, setAmount] = useState<number | null>(125050)
  const [apr, setApr] = useState<number | null>(null)
  const [vendor, setVendor] = useState('')
  const [notes, setNotes] = useState('')
  const [stage, setStage] = useState<Stage | null>(null)
  const [date, setDate] = useState<string | null>('2026-12-29')
  const [refund, setRefund] = useState(false)
  return (
    <Form
      onSubmit={async () => {
        await wait(600)
        throw new ApiError(new Response(null, { status: 422 }), {
          detail: [
            { loc: ['body', 'vendor'], msg: 'Value error, This vendor is blocked' },
            { loc: ['body', 'car_id'], msg: 'Field required' },
          ],
        })
      }}
    >
      <MoneyField
        label="Amount"
        name="amount_cents"
        value={amount}
        onChange={setAmount}
        hint={amount === null ? 'No amount' : `${String(amount)} cents`}
        required
      />
      <PercentField label="APR" name="apr_bps" value={apr} onChange={setApr} />
      <TextField label="Vendor" name="vendor" value={vendor} onChange={setVendor} />
      <SelectField
        label="Stage"
        name="stage"
        value={stage}
        onChange={setStage}
        options={stageOptions}
        required
      />
      <DateField label="Date" name="date" value={date} onChange={setDate} required />
      <TextAreaField label="Notes" name="notes" value={notes} onChange={setNotes} />
      <CheckboxField
        label="This is a refund"
        name="is_refund"
        checked={refund}
        onChange={setRefund}
        hint="It lowers the cost of the car."
      />
      <SubmitButton>Save</SubmitButton>
    </Form>
  )
}

/** A drawn receipt, not a real one. */
const DRAWN = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="white"/><g fill="gray"><rect x="60" y="80" width="300" height="40"/><rect x="60" y="200" width="480" height="20"/><rect x="60" y="260" width="420" height="20"/><rect x="60" y="780" width="480" height="40"/></g></svg>',
)}`

const examplePlace: Place = {
  address: 'example',
  carId: 0,
  words: ['receipt', 'receipts'],
  name: '$45.00 for parts',
  gone: 'The expense was deleted.',
  tryAgain: 'Open the expense to try again.',
}

const exampleUpload = (key: string, changes: Partial<Upload>): Upload => ({
  key,
  list: 'example',
  place: examplePlace,
  name: `${key}.jpg`,
  size: 1258291,
  isPdf: false,
  picture: DRAWN,
  ready: true,
  state: 'waiting',
  problem: null,
  canRetry: true,
  retried: false,
  saved: null,
  ...changes,
})

/** Each state of a row. The buttons do nothing here, since nothing is really sent. */
function ExampleFiles() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <FileRows
        files={[
          {
            id: 0,
            media_type: 'application/pdf',
            size_bytes: 348160,
            width: null,
            height: null,
            original_name: 'Invoice with a name so long that it has to take a second line and is then cut.pdf',
            created_at: '2026-12-01T15:00:00Z',
          },
        ]}
        uploads={[
          exampleUpload('Sending', { state: 'sending' }),
          exampleUpload('Trying again', { retried: true }),
          exampleUpload('Waiting', { picture: null }),
          exampleUpload('Failed', {
            state: 'failed',
            problem: 'The server is busy. Try again in a moment.',
          }),
          exampleUpload('Too large', {
            state: 'failed',
            problem: 'This file is larger than 20 MB.',
            canRetry: false,
          }),
        ]}
        onOpen={() => undefined}
        onDelete={() => undefined}
      />
      <FilePicker
        label="Add photo or PDF"
        accept="image/*,application/pdf"
        onChoose={() => undefined}
      />
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true)
        }}
      >
        Open a photo
      </Button>
      {open && (
        <PhotoSheet
          title="Receipt"
          name="Drawn receipt.jpg"
          address={DRAWN}
          width={600}
          height={900}
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

/** Each state of a small picture. There is no photo 0, so the first one does not load. */
function ExamplePhotos() {
  return (
    <PhotoGrid
      photos={[
        {
          id: 0,
          media_type: 'image/jpeg',
          size_bytes: 1258291,
          width: 600,
          height: 900,
          original_name: 'Broken.jpg',
          created_at: '2026-12-01T15:00:00Z',
        },
      ]}
      uploads={[
        exampleUpload('Sending', { state: 'sending' }),
        exampleUpload('Waiting', { picture: null }),
        exampleUpload('Failed', { state: 'failed' }),
      ]}
      round={null}
      idOf={({ id }) => `example-photo-${String(id)}`}
      onOpen={() => undefined}
    />
  )
}

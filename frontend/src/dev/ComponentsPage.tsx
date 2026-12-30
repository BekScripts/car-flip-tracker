import { useState, type ReactNode } from 'react'
import type { Loaded } from '../api/data.ts'
import { ApiError } from '../api/client.ts'
import { Bars } from '../components/Bars.tsx'
import { Button, ButtonLink } from '../components/Button.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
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
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { Profit } from '../components/Profit.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { StageBadge } from '../components/StageBadge.tsx'
import { Stat, StatGroup } from '../components/Stat.tsx'
import { EmptyState, ErrorState, LoadedState, LoadingState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { STAGES, type Stage } from '../domain/stages.ts'
import { formatDate } from '../format/date.ts'
import { formatMoney } from '../format/money.ts'
import { formatPercent } from '../format/percent.ts'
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

      <Example title="Stats">
        <StatGroup>
          <Stat label="Money tied up" value={formatMoney(1845050)} note="In 3 cars" />
          <Stat label="Average days held" value="41" />
          <Stat label="Profit" value={<Profit cents={215075} />} />
          <Stat label="Loss" value={<Profit cents={-30000} />} />
          <Stat label="A very large amount" value={formatMoney(123456789012)} />
        </StatGroup>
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
            onClick={() => undefined}
            title="2014 Ford F-150 SuperCrew Lariat with a very long name that has to wrap"
            subtitle={`Sold ${formatDate('2026-12-29')}`}
            value={<Profit cents={-30000} />}
            note={<StageBadge stage="sold" />}
          />
          <ListRow title="Loan rate" subtitle="Only information" value={formatPercent(725)} />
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
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="danger">Danger</Button>
        <Button disabled>Disabled</Button>
        <ButtonLink to="/" variant="secondary">
          Link to Home
        </ButtonLink>
      </Example>

      <Example title="Sheet, dialog and toast">
        <Overlays />
      </Example>

      <Example title="Form">
        <ExampleForm />
      </Example>

      <Example title="States">
        <LoadingState />
        <EmptyState title="No cars yet" action={<Button>Add a car</Button>}>
          Add the first car you are bidding on.
        </EmptyState>
        <ErrorState
          title="Could not load"
          message="Could not reach the API."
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
  error: 'The API did not respond in time.',
  loading: false,
  reload: () => undefined,
}

function Example({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section">
      <h2>{title}</h2>
      {children}
    </section>
  )
}

function Overlays() {
  const [open, setOpen] = useState<'sheet' | 'confirm' | null>(null)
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

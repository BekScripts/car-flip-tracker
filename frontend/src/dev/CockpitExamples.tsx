import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearch } from 'wouter'
import { Button } from '../components/Button.tsx'
import { CarPicture } from '../cars/SmallPicture.tsx'
import { DataTable } from '../components/DataTable.tsx'
import { EmptyLine } from '../components/EmptyLine.tsx'
import { FigureStrip, type StripFigure } from '../components/FigureStrip.tsx'
import { focusOn } from '../components/focus.ts'
import { List, ListRow } from '../components/List.tsx'
import { MenuButton, type MenuEntry } from '../components/MenuButton.tsx'
import { PageBand } from '../components/PageBand.tsx'
import { Panel } from '../components/Panel.tsx'
import { Profit } from '../components/Profit.tsx'
import { SectionLinks } from '../components/SectionLinks.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { StageChip } from '../components/StageChip.tsx'
import { StageMark } from '../components/StageMark.tsx'
import { StageStrip, type StageStep } from '../components/StageStrip.tsx'
import { STAGES, type Stage } from '../domain/stages.ts'
import { formatMoney } from '../format/money.ts'
import { Example } from './Example.tsx'

const stages = Object.keys(STAGES) as Stage[]

/** A drawn car, not a photo. */
const DRAWN = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 18"><rect width="24" height="18" fill="silver"/><path d="M5 12H3.500V9l1.500-3.500h14L20.500 9v3H19" fill="none" stroke="dimgray"/><circle cx="8" cy="12" r="1.500" fill="dimgray"/><circle cx="16" cy="12" r="1.500" fill="dimgray"/></svg>',
)}`

const FIGURES: readonly StripFigure[] = [
  {
    label: 'Cost so far',
    value: formatMoney(1090708),
    note: 'Also the break-even',
  },
  { label: 'Expected sale', value: formatMoney(1399000), note: 'From the bid plan' },
  {
    label: 'Expected profit',
    value: <Profit cents={277067} />,
    note: `Planned ${formatMoney(294500)}`,
  },
  { label: 'Your cash in it', value: formatMoney(483275), note: 'With a loan' },
  { label: 'Held', value: '38 days', note: 'Since Nov 24' },
]

const STEPS: readonly StageStep[] = [
  { stage: 'bought', state: 'done', date: 'Nov 24', days: '3 days' },
  { stage: 'shipping', state: 'done', date: 'Nov 27', days: '5 days' },
  { stage: 'repair', state: 'now', date: 'Since Dec 2', days: '30 days' },
  { stage: 'listed', state: 'next' },
  { stage: 'sold', state: 'later' },
]

/** The shared parts of the cockpit look (#158). */
export function CockpitExamples() {
  return (
    <>
      <Example title="Page band">
        <EdgeToEdge>
          <PageBand title="Cars" level={3} />
        </EdgeToEdge>
        <EdgeToEdge>
          <PageBand
            level={3}
            back={{ to: '/cars', label: 'Cars' }}
            picture={<img src={DRAWN} alt="" />}
            title="2018 Toyota Camry SE"
            beside={
              <>
                <StageChip stage="repair" />
                <span>
                  <strong>30 days</strong> in this stage
                </span>
              </>
            }
            actions={
              <>
                <Button>List it</Button>
                <MenuButton label="Add" entries={NOTHING_HAPPENS} />
                <MenuButton label="More" entries={NOTHING_HAPPENS} />
              </>
            }
            below={
              <>
                <StageStrip steps={STEPS} />
                <FigureStrip figures={FIGURES} />
                <ExampleSections address="band" />
              </>
            }
          >
            <p>96,240 miles, blue, clean title</p>
            <p>Lot B-204, Example Auto Auction</p>
          </PageBand>
        </EdgeToEdge>
        <EdgeToEdge>
          <PageBand
            level={3}
            title="2016 Ford F-150 SuperCrew Lariat 4x4 5.5 ft Box FX4 Off-Road Sport Appearance Package"
            beside={<StageChip stage="listed" />}
            actions={<Button>Mark as sold</Button>}
          />
        </EdgeToEdge>
      </Example>

      <Example title="Figure strip">
        <FigureStrip figures={FIGURES} />
        <p style={{ margin: 0 }}>A loss, the longest amount, and nothing to say yet:</p>
        <FigureStrip
          figures={[
            { label: 'Loss', value: <Profit cents={-999999999} />, note: 'On the sale' },
            { label: 'Expected profit', missing: 'No plan yet', note: 'Add the estimates' },
            { label: 'Held', value: '2 days' },
          ]}
        />
      </Example>

      <Example title="Figure strip that loads">
        <FigureStrip figures={FIGURES.map(({ label }) => ({ label, note: '\u00a0' }))} loading />
      </Example>

      <Example title="Figure strip with some that failed">
        <FigureStrip
          figures={FIGURES.map((figure, i) =>
            i === 1 || i === 2 ? { label: figure.label, missing: 'Could not load' } : figure,
          )}
          partly={{ title: 'Could not load all figures.', error: 'No connection.' }}
          onRetry={() => undefined}
        />
      </Example>

      {/* A part of its own: after Try again, the focus goes to the heading of the part that loaded. */}
      <Example title="Figure strip that fails once more, and then loads">
        <ExampleFailedStrip />
      </Example>

      <Example title="Stage chips">
        <div style={inARow}>
          {stages.map((stage) => (
            <StageChip key={stage} stage={stage} />
          ))}
        </div>
      </Example>

      <Example title="Stage marks">
        <div style={inARow}>
          {stages.map((stage) => (
            <StageMark key={stage} stage={stage} />
          ))}
        </div>
      </Example>

      <Example title="Stage strip">
        <StageStrip steps={STEPS} />
        <p style={{ margin: 0 }}>Just bought, one stage skipped, and sold:</p>
        <StageStrip
          steps={[
            { stage: 'bought', state: 'now', date: 'Since Dec 30', days: '2 days' },
            { stage: 'shipping', state: 'next' },
            { stage: 'repair', state: 'later' },
            { stage: 'listed', state: 'later' },
            { stage: 'sold', state: 'later' },
          ]}
        />
        <StageStrip
          steps={[
            { stage: 'bought', state: 'done', date: 'Oct 22', days: '7 days' },
            { stage: 'shipping', state: 'skipped' },
            { stage: 'repair', state: 'done', date: 'Oct 29', days: '23 days' },
            { stage: 'listed', state: 'now', date: 'Since Nov 21', days: '41 days' },
            { stage: 'sold', state: 'next' },
          ]}
        />
        <StageStrip
          steps={[
            { stage: 'bought', state: 'done', date: 'Oct 3', days: '4 days' },
            { stage: 'shipping', state: 'done', date: 'Oct 7', days: '3 days' },
            { stage: 'repair', state: 'done', date: 'Oct 10', days: '30 days' },
            { stage: 'listed', state: 'done', date: 'Nov 9', days: '31 days' },
            { stage: 'sold', state: 'now', date: 'Dec 10' },
          ]}
        />
      </Example>

      <Example title="Section links">
        <ExampleSections address="alone" />
      </Example>

      <Example title="Menu button">
        <ExampleMenus />
      </Example>

      <Example title="Panel and empty line">
        <Panel
          title="To do"
          count={2}
          action={<Button variant="quiet">Add paperwork item</Button>}
        >
          <List>
            <ListRow title="Title received" subtitle="Bought 38 days ago" />
            <ListRow to="/dev/components" title="Lien released by the lender" />
          </List>
        </Panel>
        <Panel title="Offers" action={<Button variant="quiet">Add offer</Button>}>
          <EmptyLine>No offers yet.</EmptyLine>
        </Panel>
        <Panel
          title="A heading so long that its button has to go under it on a phone"
          action={<Button variant="quiet">Add paperwork item</Button>}
        >
          <EmptyLine>Nothing here.</EmptyLine>
        </Panel>
      </Example>

      <Example title="Table">
        <Panel title="Costs against the plan" action={<Button variant="quiet">Add expense</Button>}>
          <CostTable />
        </Panel>
        <Panel title="In progress" count={CARS.length}>
          <CarTable />
        </Panel>
        <Panel title="The same, where each row opens something" count={CARS.length}>
          <CarTable opens />
        </Panel>
      </Example>
    </>
  )
}

const inARow = { display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1rem' } as const

/** As wide as the window on a phone, as the frame of #159 will draw it. */
function EdgeToEdge({ children }: { children: ReactNode }) {
  return <div style={{ marginInline: '-1rem' }}>{children}</div>
}

const nothing = () => undefined
const NOTHING_HAPPENS: readonly MenuEntry[] = [
  { label: 'Expense', onSelect: nothing },
  { label: 'Note', onSelect: nothing },
  { label: 'Edit', to: '/dev/components' },
]

/** With an address of their own, such as ?alone=costs, so Back can be tried. */
function ExampleSections({ address }: { address: string }) {
  const open = new URLSearchParams(useSearch()).get(address)
  const at = (section?: string) =>
    section === undefined ? '/dev/components' : `/dev/components?${address}=${section}`
  return (
    <SectionLinks
      label={`Parts of this car, ${address}`}
      current={at(open ?? undefined)}
      links={[
        { to: at(), label: 'Overview' },
        { to: at('costs'), label: 'Costs', count: 7 },
        { to: at('sale'), label: 'Sale' },
        { to: at('files'), label: 'Files', count: 5 },
        { to: at('notes'), label: 'Notes', count: 3 },
      ]}
    />
  )
}

/** Try again fails once more, and then it works. */
function ExampleFailedStrip() {
  const [tries, setTries] = useState(0)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!loading) return
    const timer = setTimeout(() => {
      setLoading(false)
    }, 600)
    return () => {
      clearTimeout(timer)
    }
  }, [loading])
  const failed = !loading && tries < 2
  const known = !loading && !failed
  return (
    <FigureStrip
      figures={known ? FIGURES : FIGURES.map(({ label }) => ({ label, note: '\u00a0' }))}
      loading={loading}
      error={failed ? 'The server did not respond in time.' : null}
      onRetry={() => {
        setTries(tries + 1)
        setLoading(true)
      }}
    />
  )
}

function ExampleMenus() {
  const [sheet, setSheet] = useState(false)
  const [sold, setSold] = useState(true)
  const sell = useRef<HTMLButtonElement>(null)
  const moved = useRef(false)
  // The menu that did it is gone, so the focus goes to the main button, as on the car page.
  useEffect(() => {
    if (moved.current) focusOn(sell.current)
    moved.current = false
  }, [sold])
  return (
    <>
      <div style={inARow}>
        <MenuButton
          label="Add"
          entries={[
            {
              label: 'Expense',
              onSelect: () => {
                setSheet(true)
              },
            },
            { label: 'Note', onSelect: nothing },
            { label: 'Photo', onSelect: nothing },
          ]}
        />
        <MenuButton
          label="More"
          entries={[
            { label: 'Edit', to: '/dev/components?edit=1' },
            { label: 'Move to another stage', onSelect: nothing },
            { label: 'Delete car', danger: true, onSelect: nothing },
          ]}
        />
        <MenuButton label="Saving…" busy entries={NOTHING_HAPPENS} />
        <MenuButton label="Never shown, as it has no entries" entries={[]} />
      </div>
      <p style={{ margin: 0 }}>An entry that takes its own menu away:</p>
      {sold ? (
        <div style={inARow}>
          <MenuButton
            label="Sale"
            entries={[
              {
                label: 'Undo sale',
                onSelect: () => {
                  moved.current = true
                  setSold(false)
                },
              },
            ]}
          />
        </div>
      ) : (
        <Button
          ref={sell}
          onClick={() => {
            setSold(true)
          }}
        >
          Mark as sold
        </Button>
      )}
      {sheet && (
        <Sheet
          title="Add expense"
          onClose={() => {
            setSheet(false)
          }}
        >
          <p>Escape closes the menu in here first, and then the sheet.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', minHeight: '12rem' }}>
            <MenuButton label="In a sheet" entries={NOTHING_HAPPENS} />
          </div>
        </Sheet>
      )}
    </>
  )
}

interface Cost {
  name: string
  plan: number | null
  actual: number
  difference: string
}

const COSTS: readonly Cost[] = [
  { name: 'Purchase price', plan: 850000, actual: 850000, difference: 'As planned' },
  { name: 'Auction fees', plan: 94500, actual: 94500, difference: 'As planned' },
  { name: 'Shipping', plan: 25000, actual: 27500, difference: '$25.00 over' },
  { name: 'Repairs', plan: 120000, actual: 103775, difference: '$162.25 left' },
  { name: 'Loan cost', plan: null, actual: 14933, difference: '' },
]

function CostTable() {
  return (
    <DataTable
      name="Costs against the plan"
      rows={COSTS}
      rowKey={({ name }) => name}
      columns={[
        { head: 'Cost', cell: ({ name }) => name, total: 'Total cost so far' },
        {
          head: 'Plan',
          amount: true,
          cell: ({ plan }) => (plan === null ? 'Not planned' : formatMoney(plan)),
        },
        {
          head: 'So far',
          amount: true,
          cell: ({ actual }) => formatMoney(actual),
          total: formatMoney(1090708),
        },
        { head: 'Difference', amount: true, cell: ({ difference }) => difference },
      ]}
    />
  )
}

interface ExampleCar {
  name: string
  miles: string
  stage: Stage
  inStage: string
  held: string
  cost: number | null
  price: number | null
  priceNote?: string
  profit: number | null
  profitNote?: string
  next: string
}

const CARS: readonly ExampleCar[] = [
  {
    name: '2017 Mazda CX-5 Touring',
    miles: '92,110 miles',
    stage: 'bidding',
    inStage: 'Auction Jan 4',
    held: '',
    cost: null,
    price: 640000,
    priceNote: 'max bid',
    profit: 255500,
    profitNote: 'at max bid',
    next: 'Auction in 3 days',
  },
  {
    name: '2018 Hyundai Elantra SEL',
    miles: '88,900 miles',
    stage: 'shipping',
    inStage: 'Today',
    held: '9',
    cost: 614000,
    price: null,
    profit: null,
    next: 'It arrived',
  },
  {
    name: '2016 Ford F-150 SuperCrew Lariat 4x4 5.5 ft Box FX4 Off-Road',
    miles: '101,880 miles',
    stage: 'listed',
    inStage: '41 days',
    held: '71',
    cost: 123456789,
    price: 135000000,
    profit: 11543211,
    profitNote: 'at asking',
    next: 'Mark as sold',
  },
]

/** With `opens` also a picture before each name. Here a row opens this page again. */
function CarTable({ opens = false }: { opens?: boolean }) {
  return (
    <DataTable
      name="In progress"
      rows={CARS}
      rowKey={({ name }) => name}
      {...(opens && {
        to: () => '/dev/components',
        picture: () => <CarPicture photoId={null} round={null} />,
      })}
      columns={[
        {
          head: 'Car',
          cell: ({ name }) => name,
          note: ({ miles }) => miles,
        },
        { head: 'Stage', cell: ({ stage }) => <StageMark stage={stage} /> },
        { head: 'In stage', amount: true, cell: ({ inStage }) => inStage },
        { head: 'Days held', amount: true, cell: ({ held }) => held },
        {
          head: 'Cost so far',
          amount: true,
          cell: ({ cost }) => cost !== null && formatMoney(cost),
        },
        {
          head: 'Asking',
          amount: true,
          cell: ({ price }) => price !== null && formatMoney(price),
          note: ({ priceNote }) => priceNote,
        },
        {
          head: 'Profit',
          amount: true,
          cell: ({ profit }) => (profit === null ? 'No plan yet' : <Profit cents={profit} />),
          note: ({ profitNote }) => profitNote,
        },
        { head: 'Next', cell: ({ next }) => next },
      ]}
    />
  )
}

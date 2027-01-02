import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'wouter'
import {
  endSnooze,
  fetchAlerts,
  snoozeAlert,
  type Alert,
  type AlertList,
  type SnoozedAlert,
} from './api/alerts.ts'
import { ApiError, describeError } from './api/client.ts'
import { save, useLoad, type Loaded } from './api/data.ts'
import { fetchLoans, type LoanList } from './api/loans.ts'
import { fetchSummary, type Summary } from './api/summary.ts'
import { Button, ButtonLink } from './components/Button.tsx'
import { Day } from './components/Details.tsx'
import { EmptyLine } from './components/EmptyLine.tsx'
import { DateField } from './components/fields.tsx'
import { FigureStrip } from './components/FigureStrip.tsx'
import { focusLost, focusOn, focusTitle, useTryingAgain } from './components/focus.ts'
import { Form, SubmitButton } from './components/Form.tsx'
import { Icon } from './components/Icon.tsx'
import { List, ListRow } from './components/List.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { Panel } from './components/Panel.tsx'
import { Profit } from './components/Profit.tsx'
import { Sheet } from './components/Sheet.tsx'
import { ErrorState, LoadedState, LoadingState } from './components/States.tsx'
import { useToast } from './components/toast.ts'
import { carName } from './domain/cars.ts'
import { addMonths, carNames } from './domain/loans.ts'
import { stageLines } from './domain/stageDates.ts'
import { STAGES } from './domain/stages.ts'
import { daysBetween, formatDate, formatDayDate, formatDays, today } from './format/date.ts'
import { formatMoney } from './format/money.ts'
import './HomePage.css'

/** How many alerts show before "Show all". Overdue loans always show, and do not count here. */
const FIRST_ALERTS = 5

/**
 * Where the cars stand, what needs doing, then the money. The alerts load on their own, so a failure
 * there never hides the rest, and never reads as nothing to do.
 */
export default function HomePage() {
  const summary = useLoad('summary', fetchSummary)
  const alerts = useLoad('alerts', fetchAlerts)
  // Only to name the cars of an overdue loan.
  const loans = useLoad('loans', fetchLoans)
  const hasCars = summary.data?.has_cars === true
  const toDo = (
    <ToDo
      alerts={alerts}
      loans={loans}
      hasCars={hasCars}
      // Beside the summary's own error, a message about the alerts would only add noise.
      quiet={summary.error !== null}
    />
  )
  return (
    <div className="home">
      <PageHeader title="Home" action={hasCars && <Actions />}>
        {formatDayDate(today())}
      </PageHeader>
      <LoadedState result={summary}>
        {(data) =>
          data.has_cars ? (
            <>
              <Stages cars={data.in_progress} />
              {/* One column in this order, and from 900px the money on the right. */}
              <div className="home__columns">
                <div className="home__column">{toDo}</div>
                <div className="home__column">
                  <Cash cars={data.in_progress} cents={data.money_tied_up_cents} />
                  <TheYear summary={data} />
                  <RecentlySold sold={data.recently_sold} />
                </div>
              </div>
            </>
          ) : (
            <>
              <NoCars />
              {/* Such as the backup. Below, so the buttons stay in place when it loads. */}
              {toDo}
            </>
          )
        }
      </LoadedState>
    </div>
  )
}

function Actions() {
  return (
    <div className="home-actions">
      <ButtonLink to="/cars/new" icon="plus">
        Add car
      </ButtonLink>
      <ButtonLink to="/bid" variant="secondary" icon="gavel">
        Bid calculator
      </ButtonLink>
    </div>
  )
}

function NoCars() {
  return (
    <Panel title="No cars yet">
      <div className="home-start">
        <p>
          Add a car you are bidding on, or one you already have. The money tied up in your cars and
          your profit will show up here.
        </p>
        <ButtonLink to="/cars/new" icon="plus">
          Add your first car
        </ButtonLink>
        <ButtonLink to="/bid" variant="secondary" icon="gavel">
          Work out a bid first
        </ButtonLink>
      </div>
    </Panel>
  )
}

/** Each stage of a car in progress. It opens Cars with only that stage. */
function Stages({ cars }: { cars: Summary['in_progress'] }) {
  return (
    <div className="home-stages">
      <ul aria-label="Cars by stage" role="list">
        {stageLines(cars, today()).map(({ stage, count, line }) => (
          <li key={stage}>
            <Link to={`/cars?stage=${stage}`} className={`home-stage home-stage--${stage}`}>
              {/* Said at once. Of parts under each other a browser would make "Bidding , 2 cars". */}
              <span className="visually-hidden">
                {STAGES[stage]}, {count} {count === 1 ? 'car' : 'cars'}
                {line && `, ${[line.words, line.date].filter(Boolean).join(' ')}`}
              </span>
              <span className="home-stage__count" aria-hidden="true">
                {count}
              </span>
              <span className="home-stage__name" aria-hidden="true">
                {STAGES[stage]}
              </span>
              {line && (
                <span className="home-stage__line" aria-hidden="true">
                  {line.words}
                  {line.date !== undefined && (
                    <>
                      {' '}
                      <Day>{line.date}</Day>
                    </>
                  )}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** There is at most one alert of a kind about the same car and loan. */
const keyOf = ({ kind, car, loan }: Alert) =>
  `${kind} ${String(car?.id ?? '')} ${String(loan?.id ?? '')}`

/**
 * What needs attention, the most urgent first, and what is snoozed. While the alerts load or after
 * they fail, it says so: silence would read as nothing to do. When quiet, only that is left out.
 * "Nothing to do" is only said once they have loaded, and not before there are cars.
 */
function ToDo({
  alerts,
  loans,
  hasCars,
  quiet,
}: {
  alerts: Loaded<AlertList>
  loans: Loaded<LoanList>
  hasCars: boolean
  quiet: boolean
}) {
  const showToast = useToast()
  // The list after a change, as its answer gives it, until everything has loaded again.
  const [answer, setAnswer] = useState<AlertList | null>(null)
  if (answer !== null && !alerts.loading) setAnswer(null)
  const [snoozing, setSnoozing] = useState<Alert | null>(null)
  // The alerts being changed. The ref is set at once, so a second press sends nothing either.
  const sending = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const part = useRef<HTMLElement>(null)
  const [moves, setMoves] = useState(0)
  const tryingAgain = useTryingAgain(alerts)

  // A row that goes takes the focus with it, so it moves to the heading, or without one the title.
  useEffect(() => {
    if (moves > 0 && !focusOn(part.current?.querySelector('h2'))) focusTitle()
  }, [moves])
  const focusHeading = () => {
    setMoves((n) => n + 1)
  }

  /** Returns false when the alert is being changed already. */
  async function change(alert: Alert, send: () => Promise<AlertList>): Promise<boolean> {
    const key = keyOf(alert)
    if (sending.current.has(key)) return false
    sending.current.add(key)
    setBusy(new Set(sending.current))
    try {
      setAnswer(await save(send))
      focusHeading()
      return true
    } catch (error) {
      // It is not there any more, so neither should its row be.
      if (error instanceof ApiError && error.status === 409) alerts.reload()
      throw error
    } finally {
      sending.current.delete(key)
      setBusy(new Set(sending.current))
    }
  }

  async function snooze(alert: Alert, until: string) {
    if (!(await change(alert, () => snoozeAlert(alert, until)))) return
    // Another alert's sheet may be open by now.
    setSnoozing((open) => (open !== null && keyOf(open) === keyOf(alert) ? null : open))
    showToast(`Snoozed until ${formatDate(until)}`, {
      onUndo: async () => {
        setAnswer(await save(() => endSnooze(alert)))
      },
    })
  }

  async function bringBack(alert: Alert) {
    if (await change(alert, () => endSnooze(alert))) showToast('Back in the list')
  }

  const list = answer ?? alerts.data
  // Once the list is there without them, because they failed, it stays while they load again.
  const [unnamed, setUnnamed] = useState(false)
  const without = alerts.error === null && (unnamed || (!alerts.loading && loans.error !== null))
  if (unnamed !== without) setUnnamed(without)
  // An overdue loan is shown with its cars from the start, so that it does not grow under a finger.
  const naming =
    !unnamed &&
    loans.loading &&
    loans.data === undefined &&
    list?.alerts.some((alert) => alert.kind === 'loan_overdue')
  let content: ReactNode = null
  let listed = false
  if (alerts.error !== null) {
    if (!quiet) {
      content = (
        <ErrorState
          title="Could not check what needs attention"
          message={alerts.error}
          onRetry={() => {
            alerts.reload()
            if (loans.error !== null) loans.reload()
          }}
        />
      )
    }
  } else if (list === undefined || tryingAgain || naming) {
    if (!quiet) content = <LoadingState label="Checking what needs attention…" />
  } else {
    listed = list.alerts.length > 0 || list.snoozed.length > 0
    if (listed || hasCars) {
      content = (
        // The snoozed ones are not counted, and 0 is never shown.
        <Panel title="To do" count={list.alerts.length || undefined}>
          {listed ? (
            <AlertLists
              list={list}
              loans={loans.error === null ? loans.data : undefined}
              busy={busy}
              onSnooze={setSnoozing}
              onBringBack={bringBack}
            />
          ) : (
            <EmptyLine>Nothing to do right now.</EmptyLine>
          )}
        </Panel>
      )
    }
  }
  return (
    <>
      {content !== null && (
        // One section for every state, so that the focus finds its heading after Try again.
        <section className="section" ref={part}>
          {content}
        </section>
      )}
      {snoozing && (
        <SnoozeSheet
          alert={snoozing}
          onSnooze={(until) => snooze(snoozing, until)}
          onClose={() => {
            setSnoozing(null)
            // Its row went meanwhile, so the browser has no button to give the focus back to.
            const key = keyOf(snoozing)
            const there = listed && list?.alerts.some((alert) => keyOf(alert) === key)
            if (!there) focusHeading()
          }}
        />
      )}
    </>
  )
}

function AlertLists({
  list,
  loans,
  busy,
  onSnooze,
  onBringBack,
}: {
  list: AlertList
  /** Undefined when they could not be loaded. The lender is then all that names a loan. */
  loans: LoanList | undefined
  busy: ReadonlySet<string>
  onSnooze: (alert: Alert) => void
  onBringBack: (alert: Alert) => Promise<void>
}) {
  const id = useId()
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(false)
  const rows = useRef<HTMLUListElement>(null)
  const lists = useKeepFocus()

  const now = today()
  const overdue = list.alerts.filter((alert) => alert.kind === 'loan_overdue')
  const others = list.alerts.filter((alert) => alert.kind !== 'loan_overdue')
  const shown = all ? others : others.slice(0, FIRST_ALERTS)

  function showAll() {
    flushSync(() => {
      setAll(true)
    })
    // The keyboard goes on from the first alert that was hidden, which is where the button was.
    focusOn(
      rows.current?.children
        .item(overdue.length + FIRST_ALERTS)
        ?.querySelector<HTMLElement>('a, button'),
    )
  }

  return (
    <div ref={lists}>
      {list.alerts.length === 0 ? (
        <EmptyLine>Only what you snoozed.</EmptyLine>
      ) : (
        // Safari drops the list role when the bullets are hidden, unless it is set.
        <ul className="home-alerts" role="list" ref={rows}>
          {overdue.map((alert) => (
            <OverdueItem
              key={keyOf(alert)}
              alert={alert}
              cars={loans?.loans.find((loan) => loan.id === alert.loan?.id)?.cars}
            />
          ))}
          {shown.map((alert) => (
            <AlertItem key={keyOf(alert)} alert={alert} now={now}>
              <Button
                variant="quiet"
                aria-disabled={busy.has(keyOf(alert))}
                onClick={() => {
                  if (!busy.has(keyOf(alert))) onSnooze(alert)
                }}
              >
                <span>
                  Snooze <AlertName alert={alert} now={now} />
                </span>
              </Button>
            </AlertItem>
          ))}
        </ul>
      )}
      {others.length > shown.length && (
        <div className="home-alerts__more">
          <Button variant="quiet" onClick={showAll}>
            Show all {list.alerts.length} alerts
          </Button>
        </div>
      )}
      {list.snoozed.length > 0 && (
        <div className="home-snoozed">
          <button
            type="button"
            className="home-snoozed__line"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => {
              setOpen(!open)
            }}
          >
            Snoozed: {list.snoozed.length}
            <Icon path={CHEVRON} />
          </button>
          <ul id={id} className="home-alerts" role="list" hidden={!open}>
            {list.snoozed.map((alert) => (
              <SnoozedItem
                key={keyOf(alert)}
                alert={alert}
                now={now}
                busy={busy.has(keyOf(alert))}
                onBringBack={onBringBack}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Points down, and up once the snoozed ones are open. */
const CHEVRON = 'm6 9 6 6 6-6'

/**
 * When the lists go with the focus in their panel, it moves to the heading, or to the title of the
 * screen when that went too, such as when loading them again fails. Not when all of Home goes,
 * because another screen opened. Returns a ref for what is around the lists.
 */
function useKeepFocus() {
  const lists = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = lists.current?.closest('section')
    const home = lists.current?.closest('.home')
    // Runs while the lists are still in the page.
    return () => {
      if (!panel?.contains(document.activeElement)) return
      queueMicrotask(() => {
        if (!home?.isConnected || !focusLost()) return
        if (!focusOn(panel.querySelector('h2'))) focusTitle()
      })
    }
  }, [])
  return lists
}

/**
 * A payment that is late, marked and without Snooze. The amount is for the whole loan, so it stands
 * with the lender and all its cars, or only the lender when the loans could not be loaded.
 */
function OverdueItem({
  alert,
  cars,
}: {
  alert: Alert
  cars: LoanList['loans'][number]['cars'] | undefined
}) {
  return (
    <li className="home-alert home-alert--late">
      <Link
        to={`/loans/${String(alert.loan?.id)}`}
        className="home-alert__open home-alert__open--link"
      >
        <Icon name="warning" />
        <span className="home-alert__words">
          <strong className="home-alert__title">Overdue loan payment</strong>{' '}
          <span className="home-alert__whole-loan">
            {[alert.loan?.lender, cars && carNames(cars)].filter(Boolean).join(' · ')}{' '}
          </span>
        </span>
        {alert.amount_cents !== null && (
          <span className="home-alert__side">
            <span className="home-alert__amount">{formatMoney(alert.amount_cents)}</span>
          </span>
        )}
      </Link>
    </li>
  )
}

/** Opens the loan or the car, with its button beside it, or under it where both do not fit. */
function AlertItem({
  alert,
  now,
  until,
  children,
}: {
  alert: Alert
  now: string
  until?: string
  children: ReactNode
}) {
  const { title, amountLabel, advice } = describeAlert(alert, now)
  const adviceId = useId()
  const [fixing, setFixing] = useState(false)
  const content = (
    <>
      <span className="home-alert__words">
        <strong className="home-alert__title">{title}</strong>{' '}
        {[alert.car?.name, alert.loan?.lender].filter(Boolean).map((name, index) => (
          <span key={index} className="home-alert__name">
            {name}{' '}
          </span>
        ))}
        {until !== undefined && (
          <span className="home-alert__until">
            Back <Day>{formatDate(until)}</Day>{' '}
          </span>
        )}
      </span>
      {alert.amount_cents !== null && (
        <span className="home-alert__side">
          <span className="home-alert__label">{amountLabel}</span>{' '}
          <span className="home-alert__amount">{formatMoney(alert.amount_cents)}</span>
        </span>
      )}
    </>
  )
  // The open loan of a sold car is fixed on the loan.
  let to: string | null = null
  if (alert.loan) to = `/loans/${String(alert.loan.id)}`
  else if (alert.car) to = `/cars/${String(alert.car.id)}`
  return (
    <li className="home-alert">
      {to === null ? (
        <div className="home-alert__open">{content}</div>
      ) : (
        <Link to={to} className="home-alert__open home-alert__open--link">
          {content}
        </Link>
      )}
      {advice !== undefined && (
        <Button
          variant="quiet"
          aria-expanded={fixing}
          aria-controls={adviceId}
          onClick={() => {
            setFixing(!fixing)
          }}
        >
          How to fix
        </Button>
      )}
      {children}
      {advice !== undefined && (
        <p id={adviceId} className="home-alert__advice" hidden={!fixing}>
          {advice}
        </p>
      )}
    </li>
  )
}

function SnoozedItem({
  alert,
  now,
  busy,
  onBringBack,
}: {
  alert: SnoozedAlert
  now: string
  busy: boolean
  onBringBack: (alert: Alert) => Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  async function bringBack() {
    if (busy) return
    setError(null)
    try {
      await onBringBack(alert)
    } catch (caught) {
      setError(describeError(caught))
    }
  }
  return (
    <AlertItem alert={alert} now={now} until={alert.until}>
      <Button variant="quiet" aria-disabled={busy} onClick={() => void bringBack()}>
        <span>
          Bring back now <AlertName alert={alert} now={now} />
        </span>
      </Button>
      {/* Under the button, so it stays where it was pressed. */}
      {error !== null && (
        <div className="home-alert__error">
          <ErrorState title="Not brought back" message={error} />
        </div>
      )}
    </AlertItem>
  )
}

/** What a button is about, for screen readers. */
function AlertName({ alert, now }: { alert: Alert; now: string }) {
  return (
    <span className="visually-hidden">
      {describeAlert(alert, now).title} {alert.car?.name} {alert.loan?.lender}
    </span>
  )
}

/**
 * An alert in words: short facts, never that something is illegal, required or not allowed. See
 * "Alerts" in docs/domain.md.
 */
function describeAlert(
  alert: Alert,
  now: string,
): { title: ReactNode; amountLabel?: string; advice?: string } {
  switch (alert.kind) {
    case 'loan_overdue':
      return { title: 'Overdue loan payment' }
    case 'auction_soon':
      return { title: <>Auction {onDay(alert.date, now)}</> }
    case 'pickup':
      return {
        title:
          alert.date < now ? (
            <>
              Pickup deadline was <Day>{formatDate(alert.date)}</Day>
            </>
          ) : (
            <>Pick up by {onDay(alert.date, now)}</>
          ),
      }
    case 'loan_due':
      return { title: <>Payment due {onDay(alert.date, now)}</>, amountLabel: 'Due' }
    case 'auction_passed':
      return {
        title: (
          <>
            Auction was <Day>{formatDate(alert.date)}</Day>, still in bidding
          </>
        ),
      }
    case 'sold_loan_open':
      return {
        title: (
          <>
            Sold <Day>{formatDate(alert.date)}</Day>, loan not paid off
          </>
        ),
        amountLabel: 'Still owed',
      }
    case 'backup':
      return {
        title: 'No good backup in the last 48 hours',
        advice:
          'Check that the server was on at night, then run scripts/backup.sh there and read what ' +
          'it says. Step 9 of docs/server-setup.md explains it.',
      }
    case 'title':
      return {
        title: `Title not ticked off, bought ${formatDays(daysBetween(alert.date, now))} ago`,
      }
    case 'repairs_over':
      return { title: 'Repairs above the estimate', amountLabel: 'Over by' }
    case 'listed_long':
      return { title: `Listed for ${formatDays(daysBetween(alert.date, now))}` }
  }
}

/** "today", "tomorrow" or "Jan 5, 2027". */
function onDay(date: string, now: string): ReactNode {
  const days = daysBetween(now, date)
  if (days === 0) return 'today'
  return days === 1 ? 'tomorrow' : <Day>{formatDate(date)}</Day>
}

/** "2026-12-31" a number of days on. */
function daysOn(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Put an alert off with one press, or until a date. When that fails, it stays and says why. */
function SnoozeSheet({
  alert,
  onSnooze,
  onClose,
}: {
  alert: Alert
  onSnooze: (until: string) => Promise<void>
  onClose: () => void
}) {
  // The day it opened, so that nothing changes under a finger at midnight.
  const [now] = useState(today)
  const [date, setDate] = useState<string | null>(null)
  // The days being sent, so that no other can be sent meanwhile.
  const [saving, setSaving] = useState<number | 'date' | null>(null)
  const sending = useRef(false)
  const [error, setError] = useState<string | null>(null)

  async function send(choice: number | 'date', until: string) {
    if (sending.current) return
    sending.current = true
    setSaving(choice)
    setError(null)
    try {
      await onSnooze(until)
    } finally {
      sending.current = false
      setSaving(null)
    }
  }

  async function pick(days: number) {
    try {
      await send(days, daysOn(now, days))
    } catch (caught) {
      // The server may be a day ahead, and says what is wrong with the day.
      const problem = caught instanceof ApiError ? caught.fieldErrors.until : undefined
      setError(problem ?? describeError(caught))
    }
  }

  return (
    <Sheet title="Snooze" onClose={onClose}>
      <p>
        <strong>{describeAlert(alert, now).title}</strong>
        {[alert.car?.name, alert.loan?.lender].filter(Boolean).map((name, index) => (
          <span key={index} className="home-snooze__name">
            {name}
          </span>
        ))}
      </p>
      <p>
        It comes back on the day you pick
        {alert.date !== null && ', or at once when its date changes'}.
      </p>
      {error !== null && <ErrorState title="Not snoozed" message={error} />}
      {SNOOZES.map(({ days, label }) => (
        <Button
          key={days}
          variant="secondary"
          aria-disabled={saving !== null}
          onClick={() => void pick(days)}
        >
          {saving === days ? (
            'Saving…'
          ) : (
            <span>
              {label}, <Day>{formatDate(daysOn(now, days))}</Day>
            </span>
          )}
        </Button>
      ))}
      <Form
        onSubmit={async () => {
          if (date !== null) await send('date', date)
        }}
      >
        <DateField
          label="Another date"
          name="until"
          value={date}
          onChange={setDate}
          min={daysOn(now, 1)}
          max={addMonths(now, 12)}
          required
        />
        <SubmitButton>Snooze until this date</SubmitButton>
      </Form>
    </Sheet>
  )
}

const SNOOZES = [
  { days: 1, label: 'Tomorrow' },
  { days: 3, label: 'In 3 days' },
  { days: 7, label: 'In a week' },
]

/** The one large figure: the owner's own cash in the cars that are bought and not sold yet. */
function Cash({ cars, cents }: { cars: Summary['in_progress']; cents: number }) {
  const unsold = cars.filter((car) => car.stage !== 'bidding').length
  const counted = unsold === 0 ? '' : `${String(unsold)} `
  return (
    <dl className="home-cash">
      <dt>{`Your cash in ${counted}unsold ${unsold === 1 ? 'car' : 'cars'}`}</dt>
      <dd>{formatMoney(cents)}</dd>
    </dl>
  )
}

/** One line in a year without a sale, as every figure would be empty. */
function TheYear({ summary }: { summary: Summary }) {
  const { average_profit_cents: average, average_days_held: days } = summary
  const missing = 'None yet'
  return (
    <Panel
      title={`${String(summary.year)} so far`}
      action={
        <ButtonLink to="/business/reports" variant="quiet">
          Reports
        </ButtonLink>
      }
    >
      {summary.cars_sold === 0 ? (
        <EmptyLine>No car sold yet this year.</EmptyLine>
      ) : (
        <div className="home-year">
          <FigureStrip
            figures={[
              { label: 'Profit', value: <Profit cents={summary.profit_cents} /> },
              { label: 'Cars sold', value: summary.cars_sold },
              {
                label: 'Average profit per car',
                value: average === null ? undefined : <Profit cents={average} />,
                missing,
              },
              { label: 'Average days held', value: days ?? undefined, missing },
            ]}
          />
        </div>
      )}
    </Panel>
  )
}

function RecentlySold({ sold }: { sold: Summary['recently_sold'] }) {
  if (sold.length === 0) return null
  return (
    <Panel title="Recently sold">
      <List>
        {sold.map(({ car, profit_cents: profit }) => (
          <ListRow
            key={car.id}
            to={`/cars/${String(car.id)}`}
            title={carName(car)}
            subtitle={
              car.sale_date && (
                <>
                  Sold <Day>{formatDate(car.sale_date)}</Day>
                </>
              )
            }
            valueLabel={profit < 0 ? 'Loss' : 'Profit'}
            value={<Profit cents={profit} />}
          />
        ))}
      </List>
    </Panel>
  )
}

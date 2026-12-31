import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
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
import { CarRow } from './cars/CarRow.tsx'
import { AlertRow } from './components/AlertRow.tsx'
import { Button, ButtonLink } from './components/Button.tsx'
import { Day } from './components/Details.tsx'
import { DateField } from './components/fields.tsx'
import { focusLost, focusOn, focusTitle, useTryingAgain } from './components/focus.ts'
import { Form, SubmitButton } from './components/Form.tsx'
import { Icon } from './components/Icon.tsx'
import { List, ListRow } from './components/List.tsx'
import { PageHeader } from './components/PageHeader.tsx'
import { Profit } from './components/Profit.tsx'
import { Sheet } from './components/Sheet.tsx'
import { StageBadge } from './components/StageBadge.tsx'
import { Figure, Stat, StatGroup } from './components/Stat.tsx'
import { EmptyState, ErrorState, LoadedState, LoadingState } from './components/States.tsx'
import { useToast } from './components/toast.ts'
import { carName } from './domain/cars.ts'
import { addMonths, carNames } from './domain/loans.ts'
import { WORKING_STAGES } from './domain/stages.ts'
import { daysBetween, formatDate, formatDayDate, formatDays, today } from './format/date.ts'
import { formatMoney } from './format/money.ts'
import { useMediaQuery } from './useMediaQuery.ts'
import './HomePage.css'

/** Where Home takes two columns, and Add car and Bid calculator move up beside the title. */
const DESK = '(min-width: 56.25rem)'

/** The stages of a car in progress, each counted under the money tied up. */
const IN_PROGRESS_STAGES = ['bidding', ...WORKING_STAGES] as const

/** How many alerts show before "Show all". Overdue loans always show, and do not count here. */
const FIRST_ALERTS = 5

/**
 * What needs attention, then the owner's money, then the cars being worked on. The alerts load
 * on their own, so a failure there never hides the rest, and never reads as nothing to do.
 */
export default function HomePage() {
  const summary = useLoad('summary', fetchSummary)
  const alerts = useLoad('alerts', fetchAlerts)
  // Only to name the cars of an overdue loan.
  const loans = useLoad('loans', fetchLoans)
  // Drawn in one place at a time, so the keyboard meets them where they are seen.
  const desk = useMediaQuery(DESK)
  const hasCars = summary.data?.has_cars === true
  const attention = (
    <NeedsAttention
      alerts={alerts}
      loans={loans}
      // Beside the summary's own error, a message about the alerts would only add noise.
      quiet={summary.error !== null}
    />
  )
  return (
    <div className="home">
      <div className="home__head">
        <PageHeader title="Home" action={desk && hasCars ? <Actions /> : undefined} />
        <p className="home__date">{formatDayDate(today())}</p>
      </div>
      <LoadedState result={summary}>
        {(data) =>
          data.has_cars ? (
            <Overview
              summary={data}
              attention={attention}
              actions={!desk}
            />
          ) : (
            <>
              <EmptyState
                title="No cars yet"
                action={
                  <div className="home-start">
                    <ButtonLink to="/cars/new" icon="plus">
                      Add your first car
                    </ButtonLink>
                    <ButtonLink to="/bid" variant="secondary" icon="gavel">
                      Work out a bid first
                    </ButtonLink>
                  </div>
                }
              >
                Add a car you are bidding on, or one you already have. The money tied up in your
                cars and your profit will show up here.
              </EmptyState>
              {/* Such as the backup. Below, so the buttons stay in place when it loads. */}
              {attention}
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

/** On a phone one column in this order. From 900px the year and the sales move to the right. */
function Overview({
  summary,
  attention,
  actions,
}: {
  summary: Summary
  attention: ReactNode
  actions: boolean
}) {
  return (
    <div className="home__columns">
      <div className="home__column">
        {attention}
        <MoneyTiedUp cars={summary.in_progress} cents={summary.money_tied_up_cents} />
        {actions && <Actions />}
        <InProgress cars={summary.in_progress} />
      </div>
      <div className="home__column">
        <TheYear summary={summary} />
        <RecentlySold sold={summary.recently_sold} />
      </div>
    </div>
  )
}

/** There is at most one alert of a kind about the same car and loan. */
const keyOf = ({ kind, car, loan }: Alert) =>
  `${kind} ${String(car?.id ?? '')} ${String(loan?.id ?? '')}`

/**
 * What needs attention, the most urgent first, and what is snoozed. While the alerts load or after
 * they fail, it says so: silence would read as nothing to do. When quiet, only that is left out.
 */
function NeedsAttention({
  alerts,
  loans,
  quiet,
}: {
  alerts: Loaded<AlertList>
  loans: Loaded<LoanList>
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
  const heading = useRef<HTMLHeadingElement>(null)
  const [moves, setMoves] = useState(0)
  const tryingAgain = useTryingAgain(alerts)

  // A row that goes takes the focus with it, so it moves to the heading, or without one the title.
  useEffect(() => {
    if (moves > 0 && !focusOn(heading.current)) focusTitle()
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
  let named = false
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
  } else if (list.alerts.length > 0 || list.snoozed.length > 0) {
    named = true
    content = (
      <AlertLists
        list={list}
        loans={loans.error === null ? loans.data : undefined}
        heading={heading}
        busy={busy}
        onSnooze={setSnoozing}
        onBringBack={bringBack}
      />
    )
  }
  return (
    <>
      {content !== null && (
        // One section for every state, so that the focus finds its heading after Try again.
        <section className="section" aria-labelledby={named ? 'attention-title' : undefined}>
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
            const there = named && list?.alerts.some((alert) => keyOf(alert) === key)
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
  heading,
  busy,
  onSnooze,
  onBringBack,
}: {
  list: AlertList
  /** Undefined when they could not be loaded. The lender is then all that names a loan. */
  loans: LoanList | undefined
  heading: RefObject<HTMLHeadingElement | null>
  busy: ReadonlySet<string>
  onSnooze: (alert: Alert) => void
  onBringBack: (alert: Alert) => Promise<void>
}) {
  const id = useId()
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(false)
  const rows = useRef<HTMLUListElement>(null)
  useKeepFocus(heading)

  const now = today()
  const overdue = list.alerts.filter((alert) => alert.kind === 'loan_overdue')
  const others = list.alerts.filter((alert) => alert.kind !== 'loan_overdue')
  const shown = all ? others : others.slice(0, FIRST_ALERTS)

  function showAll() {
    flushSync(() => {
      setAll(true)
    })
    // The keyboard goes on from the first alert that was hidden, which is where the button was.
    focusOn(rows.current?.children.item(FIRST_ALERTS)?.querySelector<HTMLElement>('a, button'))
  }

  return (
    <>
      <h2 id="attention-title" ref={heading}>
        Needs attention
      </h2>
      {overdue.map((alert) => {
        const cars = loans?.loans.find((loan) => loan.id === alert.loan?.id)?.cars
        return (
          <AlertRow
            key={keyOf(alert)}
            to={`/loans/${String(alert.loan?.id)}`}
            title="Overdue loan payment"
            // The amount is for the whole loan, so it is labelled with the lender and all its cars.
            detail={[alert.loan?.lender, cars && carNames(cars)].filter(Boolean).join(' · ')}
            amount={alert.amount_cents !== null && formatMoney(alert.amount_cents)}
          />
        )
      })}
      {list.alerts.length === 0 && <p className="home-alerts__none">Only what you snoozed.</p>}
      {others.length > 0 && (
        // Safari drops the list role when the bullets are hidden, unless it is set.
        <ul className="home-alerts" role="list" ref={rows}>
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
        <Button variant="quiet" onClick={showAll}>
          Show all {list.alerts.length} alerts
        </Button>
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
    </>
  )
}

/** Points down, and up once the snoozed ones are open. */
const CHEVRON = 'm6 9 6 6 6-6'

/**
 * When the lists go with the focus in them, such as when loading them again fails, it moves to the
 * title of the screen. Not when all of Home goes, because another screen opened.
 */
function useKeepFocus(heading: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const section = heading.current?.closest('section')
    const home = heading.current?.closest('.home')
    // Runs while the lists are still in the page.
    return () => {
      if (!section?.contains(document.activeElement)) return
      queueMicrotask(() => {
        if (home?.isConnected && focusLost()) focusTitle()
      })
    }
  }, [heading])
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
  const content = (
    <>
      <span className="home-alert__words">
        <strong className="home-alert__title">{title}</strong>{' '}
        {[alert.car?.name, alert.loan?.lender].filter(Boolean).map((name, index) => (
          <span key={index} className="home-alert__name">
            {name}{' '}
          </span>
        ))}
        {advice !== undefined && <span className="home-alert__advice">{advice} </span>}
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
      {children}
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

/** The one large figure, with the cars in each stage under it. */
function MoneyTiedUp({ cars, cents }: { cars: Summary['in_progress']; cents: number }) {
  const unsold = cars.filter((car) => car.stage !== 'bidding').length
  return (
    <div className="home-money">
      <Figure
        label="Money tied up"
        cents={cents}
        note={
          unsold > 0
            ? `Your own cash in ${String(unsold)} unsold ${unsold === 1 ? 'car' : 'cars'}`
            : undefined
        }
      />
      <ul className="home-stages" aria-label="Cars by stage" role="list">
        {IN_PROGRESS_STAGES.map((stage) => (
          <li key={stage}>
            <span className="home-stages__count">
              {cars.filter((car) => car.stage === stage).length}
            </span>{' '}
            <StageBadge stage={stage} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The cars not sold or lost, in the order the API gives. */
function InProgress({ cars }: { cars: Summary['in_progress'] }) {
  const now = today()
  return (
    <section className="section" aria-labelledby="in-progress-title">
      <div className="home-section-head">
        <h2 id="in-progress-title">In progress</h2>
        <ButtonLink to="/cars" variant="quiet">
          All cars
        </ButtonLink>
      </div>
      {cars.length === 0 ? (
        <EmptyState title="No cars in progress" />
      ) : (
        <List>
          {cars.map((car) => (
            <CarRow key={car.id} car={car} today={now} />
          ))}
        </List>
      )}
    </section>
  )
}

function TheYear({ summary }: { summary: Summary }) {
  const none = 'None yet'
  return (
    <section className="section" aria-labelledby="year-title">
      <h2 id="year-title">{String(summary.year)} so far</h2>
      <StatGroup>
        <Stat label="Profit" value={<Profit cents={summary.profit_cents} />} />
        <Stat label="Cars sold" value={summary.cars_sold} />
        <Stat
          label="Average profit per car"
          value={
            summary.average_profit_cents === null ? (
              none
            ) : (
              <Profit cents={summary.average_profit_cents} />
            )
          }
        />
        <Stat label="Average days held" value={summary.average_days_held ?? none} />
      </StatGroup>
    </section>
  )
}

function RecentlySold({ sold }: { sold: Summary['recently_sold'] }) {
  if (sold.length === 0) return null
  return (
    <section className="section" aria-labelledby="recently-sold-title">
      <h2 id="recently-sold-title">Recently sold</h2>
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
    </section>
  )
}

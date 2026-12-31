import { getJson, sendJson } from './client.ts'

/** What an alert is about, and its date and amount. See "Alerts" in docs/domain.md. */
interface Subject {
  /** What is overdue, due or still owed, or how far the repairs are over their estimate. */
  amount_cents: number | null
  /** The backup is about neither, and the open loan of a sold car about both. */
  car: { id: number; name: string } | null
  loan: { id: number; lender: string } | null
}

/** Facts only: the words are for the screen. A snooze belongs to the alert's date. */
export type Alert = Subject &
  (
    | {
        kind:
          | 'auction_soon'
          | 'pickup'
          | 'loan_due'
          | 'auction_passed'
          | 'sold_loan_open'
          | 'title'
          | 'listed_long'
        date: string
      }
    | { kind: 'loan_overdue' | 'backup' | 'repairs_over'; date: null }
  )

/** With the day it comes back. */
export type SnoozedAlert = Alert & { until: string }

/** Both the most urgent first. */
export interface AlertList {
  alerts: Alert[]
  snoozed: SnoozedAlert[]
}

export const fetchAlerts = async (signal: AbortSignal) =>
  (await getJson('/api/alerts', signal)) as AlertList

/** Put it off until a day from tomorrow to a year from today. Answers with the list after it. */
export const snoozeAlert = async ({ kind, car, loan }: Alert, until: string) =>
  (await sendJson('PUT', '/api/alerts/snooze', {
    kind,
    car_id: car?.id ?? null,
    loan_id: loan?.id ?? null,
    until,
  })) as AlertList

/** Bring it back now. Answers with the list after it. */
export const endSnooze = async ({ kind, car, loan }: Alert) => {
  const params = new URLSearchParams({ kind })
  if (car) params.set('car_id', String(car.id))
  if (loan) params.set('loan_id', String(loan.id))
  return (await sendJson('DELETE', `/api/alerts/snooze?${params.toString()}`)) as AlertList
}

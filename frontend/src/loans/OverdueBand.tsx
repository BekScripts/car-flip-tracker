import { Icon } from '../components/Icon.tsx'
import { formatMoney } from '../format/money.ts'

/** The overdue amount of a loan on the warning band, as on the car page. */
export function OverdueBand({ cents, announce = false }: { cents: number; announce?: boolean }) {
  return (
    <div className="loan-overdue" role={announce ? 'alert' : undefined}>
      <dl>
        <dt>
          <Icon name="warning" />
          Overdue
        </dt>
        <dd>{formatMoney(cents)}</dd>
      </dl>
    </div>
  )
}

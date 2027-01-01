import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import alertRowCss from './AlertRow.css?raw'
import { AlertRow } from './AlertRow.tsx'
import barsCss from './Bars.css?raw'
import { Bars } from './Bars.tsx'
import { Button, ButtonLink } from './Button.tsx'
import { Icon } from './Icon.tsx'
import { Ledger, LedgerRow } from './Ledger.tsx'
import listCss from './List.css?raw'
import { List, ListRow } from './List.tsx'
import { PageHeader } from './PageHeader.tsx'
import stageBadgeCss from './StageBadge.css?raw'
import { StageBadge } from './StageBadge.tsx'
import statCss from './Stat.css?raw'
import { Figure, Stat, StatGroup } from './Stat.tsx'
import { ErrorState } from './States.tsx'

afterEach(cleanup)

/** The declarations of a rule, by its exact selector. */
function rule(css: string, selector: string) {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`No rule for ${selector}`)
  return css.slice(start, css.indexOf('}', start))
}

const LONG_NAME =
  '2016 Ford F-150 SuperCrew Lariat 4x4 5.5 ft Box FX4 Off-Road Sport Appearance Package'

describe('Icon', () => {
  it('is hidden from screen readers, by name or by path', () => {
    const { container } = render(
      <>
        <Icon name="warning" />
        <Icon path="M4 7h16" />
      </>,
    )
    const icons = container.querySelectorAll('svg')
    expect(icons).toHaveLength(2)
    for (const icon of icons) {
      expect(icon.getAttribute('aria-hidden')).toBe('true')
      expect(icon.getAttribute('class')).toBe('icon')
    }
    expect(icons[1]?.querySelector('path')?.getAttribute('d')).toBe('M4 7h16')
  })
})

describe('Button', () => {
  it('draws an icon before the label, and is named by the label alone', () => {
    render(
      <>
        <Button icon="plus">Add car</Button>
        <ButtonLink to="/bid" variant="quiet" icon="gavel">
          Bid calculator
        </ButtonLink>
      </>,
    )
    const button = screen.getByRole('button', { name: 'Add car' })
    expect(button.firstElementChild?.tagName).toBe('svg')
    const link = screen.getByRole('link', { name: 'Bid calculator' })
    expect(link.className).toBe('button button--quiet')
    expect(link.firstElementChild?.tagName).toBe('svg')
  })

  it('has a quiet kind: no border, only as wide as its label', () => {
    const onClick = vi.fn()
    render(
      <Button variant="quiet" onClick={onClick}>
        Move to another stage
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Move to another stage' })
    expect(button.className).toBe('button button--quiet')
    expect(button.getAttribute('type')).toBe('button')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })
})

describe('List', () => {
  it('keeps the title of a row that opens something to two lines', () => {
    render(
      <List>
        <ListRow to="/cars/2" title={LONG_NAME} subtitle="Repair" />
      </List>,
    )
    const link = screen.getByRole('link', { name: new RegExp(LONG_NAME) })
    const title = within(link).getByText(LONG_NAME)
    expect(title.className).toBe('list-row__title list-row__title--two-lines')
    expect(rule(listCss, '.list-row__title--two-lines')).toContain('-webkit-line-clamp: 2')
  })

  it('never cuts the title of a row that opens nothing', () => {
    const note = `${LONG_NAME}, with a long note that can be read nowhere else. `.repeat(3).trim()
    render(
      <List>
        <ListRow title={note} value="$1.00" />
      </List>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(note).className).toBe('list-row__title')
  })

  it('puts a label above the amount', () => {
    render(
      <List>
        <ListRow to="/cars/2" title="2016 Toyota Camry" valueLabel="Paid" value="$6,200.00" />
      </List>,
    )
    const label = screen.getByText('Paid')
    expect(label.className).toBe('list-row__value-label')
    expect(label.nextElementSibling?.textContent).toBe('$6,200.00')
    expect(screen.getByRole('link').textContent).toBe('2016 Toyota CamryPaid $6,200.00')
  })

  it('makes every row at least 60px tall', () => {
    expect(rule(listCss, '.list-row')).toContain('min-height: 3.75rem')
  })
})

describe('StageBadge', () => {
  it('is the stage name after a bar, without a tinted box', () => {
    render(<StageBadge stage="repair" />)
    const badge = screen.getByText('Repair')
    expect(badge.className).toBe('stage-badge stage-badge--repair')
    expect(rule(stageBadgeCss, '.stage-badge::before')).toContain('width: 3px')
    expect(rule(stageBadgeCss, '.stage-badge')).not.toContain('background')
  })
})

describe('StatGroup', () => {
  it('holds five figures in one panel, with lines between them', () => {
    const { container } = render(
      <StatGroup>
        <Stat label="Money tied up" value="$18,450.50" note="In 3 cars" />
        <Stat label="Profit 2026" value="+$2,150.75" />
        <Stat label="Cars sold 2026" value="7" />
        <Stat label="Average profit per car" value="−$300.00" />
        <Stat label="A very large amount" value="$1,234,567,890.12" />
      </StatGroup>,
    )
    const group = container.firstElementChild
    expect(group?.className).toBe('stat-group')
    expect(group?.children).toHaveLength(5)
    expect(screen.getByText('A very large amount').nextElementSibling?.textContent).toBe(
      '$1,234,567,890.12',
    )
    // Each draws its lines on the left and top, so they follow the wrap, and has no box of its own.
    const grouped = rule(statCss, '.stat-group > .stat')
    expect(grouped).toContain('border: none')
    expect(grouped).toContain('-1px 0 0 var(--hairline)')
    expect(rule(statCss, '.stat-group')).toContain('flex-wrap: wrap')
  })

  it('never breaks an amount inside the number: a long one moves to a line of its own', () => {
    // As wide as its amount, so the group wraps the stat instead of the number.
    expect(rule(statCss, '.stat-group > .stat')).toContain('flex: 1 1 auto')
    expect(rule(statCss, '.stat__value')).toContain('overflow-wrap: break-word')
    expect(rule(statCss, '.stat__value')).not.toContain('anywhere')
    // The labels wrap and leave the width to the amount.
    expect(rule(statCss, '.stat dt,\n.stat__note')).toContain('contain: inline-size')
  })

  it('leaves a stat on its own as a panel', () => {
    expect(rule(statCss, '.stat')).toContain('border: 1px solid var(--hairline)')
  })
})

describe('Figure', () => {
  it('shows the cents smaller, but always', () => {
    const { container } = render(<Figure label="Money tied up" cents={2794750} />)
    expect(screen.getByText('Money tied up').tagName).toBe('DT')
    const value = container.querySelector('.figure__value')
    expect(value?.textContent).toBe('$27,947.50')
    expect(screen.getByText('.50').className).toBe('figure__cents')
  })

  it('shows a loss with the minus sign, and whole dollars with .00', () => {
    render(
      <>
        <Figure label="Loss" cents={-65000} />
        <Figure label="Even" cents={100} />
      </>,
    )
    expect(screen.getByText('−\u2060$650')).toBeDefined()
    expect(screen.getAllByText('.00')).toHaveLength(2)
  })

  it('keeps the amount on one line, never under 14px', () => {
    const value = rule(statCss, '.figure__value')
    expect(value).toContain('white-space: nowrap')
    expect(value).toContain('max(var(--font-size-detail), min(var(--font-size-hero), 13cqi))')
  })
})

describe('Ledger', () => {
  it('lists labels and amounts, leaves out empty ones, and ends with the total', () => {
    const { container } = render(
      <Ledger total={{ label: 'Total cost so far', value: '$20,057.57' }}>
        <LedgerRow label="Purchase price">$16,900.00</LedgerRow>
        <LedgerRow label="Not known yet">{null}</LedgerRow>
        <LedgerRow label="Refunds">−$45.00</LedgerRow>
      </Ledger>,
    )
    const rows = [...container.querySelectorAll('.ledger__row')].map((row) => row.textContent)
    expect(rows).toEqual([
      'Purchase price$16,900.00',
      'Refunds−$45.00',
      'Total cost so far$20,057.57',
    ])
    expect(container.querySelector('.ledger__row:last-child')?.className).toBe(
      'ledger__row ledger__row--total',
    )
    expect(screen.queryByText('Not known yet')).toBeNull()
  })
})

describe('AlertRow', () => {
  it('is a link with a warning icon, the words and the amount', () => {
    render(
      <AlertRow
        to="/loans/1"
        title="Overdue loan payment"
        detail="Westlake Floor Plan"
        amount="$2,132.38"
      />,
    )
    const link = screen.getByRole('link', { name: /Overdue loan payment/ })
    expect(link.getAttribute('href')).toBe('/loans/1')
    expect(link.textContent).toBe('Overdue loan payment Westlake Floor Plan$2,132.38')
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(rule(alertRowCss, '.alert-row__amount')).toContain('white-space: nowrap')
  })

  it('lets the amount go under the words, on the right, where both do not fit', () => {
    expect(rule(alertRowCss, '.alert-row')).toContain('flex-wrap: wrap')
    expect(rule(alertRowCss, '.alert-row__words')).toContain('flex: 1 1 min(5.5rem')
    expect(rule(alertRowCss, '.alert-row__amount')).toContain('margin-inline-start: auto')
  })
})

describe('Bars', () => {
  it('are neutral, so they do not look like buttons', () => {
    render(<Bars bars={[{ label: 'Parts', value: 1, text: '$0.01' }]} />)
    expect(screen.getByText('Parts')).toBeDefined()
    expect(rule(barsCss, '.bars__fill')).toContain('background: var(--muted)')
  })
})

describe('ErrorState', () => {
  it('has a warning icon in the band, and a retry icon on Try again', () => {
    const onRetry = vi.fn()
    render(
      <ErrorState
        title="Could not load"
        message="The server did not respond in time."
        onRetry={onRetry}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('Could not loadThe server did not respond in time.')
    expect(alert.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    const retry = screen.getByRole('button', { name: 'Try again' })
    expect(retry.querySelector('svg')).not.toBeNull()
    fireEvent.click(retry)
    expect(onRetry).toHaveBeenCalledOnce()
  })
})

describe('PageHeader', () => {
  it('draws the back icon before the back link', () => {
    render(<PageHeader title="2016 Ford F-150" back={{ to: '/cars', label: 'Cars' }} />)
    const back = screen.getByRole('link', { name: 'Cars' })
    expect(back.textContent).toBe('Cars')
    expect(back.firstElementChild?.tagName).toBe('svg')
  })

  it('draws the band of a screen, with its facts and its button, and names the browser tab', () => {
    const { container } = render(
      <PageHeader title="Home" action={<Button>Add car</Button>}>
        Friday, Jan 1, 2027
      </PageHeader>,
    )
    expect(document.title).toBe('Home · Car Flip Tracker')
    const band = container.querySelector('header')
    expect(band?.className).toBe('page-band page-band--page page-band--beside')
    expect(band?.textContent).toBe('HomeFriday, Jan 1, 2027Add car')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Home')
  })

  it('leaves no empty place for a button that is not there yet', () => {
    const { container } = render(<PageHeader title="Loans" action={false} />)
    expect(container.querySelector('.page-band__top')?.childElementCount).toBe(1)
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { STAGES, type Stage } from '../domain/stages.ts'
import { Button } from './Button.tsx'
import { DataTable } from './DataTable.tsx'
import { EmptyLine } from './EmptyLine.tsx'
import { FigureStrip } from './FigureStrip.tsx'
import { PageBand } from './PageBand.tsx'
import { PageHeader } from './PageHeader.tsx'
import { Panel } from './Panel.tsx'
import { Profit } from './Profit.tsx'
import { SectionLinks } from './SectionLinks.tsx'
import chipCss from './StageChip.css?raw'
import { StageChip } from './StageChip.tsx'
import markCss from './StageMark.css?raw'
import { StageMark } from './StageMark.tsx'
import { StageStrip } from './StageStrip.tsx'
import { ErrorState, LoadingState } from './States.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const stages = Object.keys(STAGES) as Stage[]

describe('PageBand', () => {
  it('is only the title when there is nothing else, and leaves the name of the tab alone', () => {
    document.title = 'Before'
    const { container } = render(<PageBand title="Cars" />)
    expect(screen.getByRole('heading', { level: 1, name: 'Cars' })).toBeTruthy()
    expect(container.querySelectorAll('a, button, img')).toHaveLength(0)
    expect(container.querySelector('.page-band__top')?.childElementCount).toBe(1)
    expect(document.title).toBe('Before')
  })

  it('has who, the buttons and what is below in that order', () => {
    render(
      <PageBand
        title="2018 Toyota Camry SE"
        back={{ to: '/cars', label: 'Cars' }}
        picture={<img src="data:," alt="The car" />}
        beside={<StageChip stage="repair" />}
        actions={<Button>List it</Button>}
        below={<p>Below</p>}
      >
        96,240 miles
      </PageBand>,
    )
    expect(screen.getByRole('link', { name: 'Cars' }).getAttribute('href')).toBe('/cars')
    const inOrder = [
      screen.getByRole('link', { name: 'Cars' }),
      screen.getByRole('img', { name: 'The car' }),
      screen.getByRole('heading', { level: 1 }),
      screen.getByText('Repair'),
      screen.getByText('96,240 miles'),
      screen.getByRole('button', { name: 'List it' }),
      screen.getByText('Below'),
    ]
    inOrder.slice(1).forEach((element, i) => {
      expect(
        (inOrder[i]?.compareDocumentPosition(element) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })
  })
})

describe('PageHeader', () => {
  it('passes on the parts of the band, with several buttons in a row of their own', () => {
    const { container } = render(
      <PageHeader
        title="2018 Toyota Camry"
        picture={<img src="/small.jpg" alt="" />}
        beside={<StageChip stage="repair" />}
        actions={<Button>List it</Button>}
        below={<p>Below</p>}
      >
        <p>Lot B-204</p>
      </PageHeader>,
    )
    expect(container.querySelector('.page-band__picture img')).not.toBeNull()
    expect(container.querySelector('.page-band__name')?.textContent).toBe('2018 Toyota CamryRepair')
    expect(container.querySelector('.page-band__facts')?.textContent).toBe('Lot B-204')
    expect(screen.getByText('Below')).toBeDefined()
    expect(container.querySelector('.page-band--beside')).toBeNull()
    cleanup()
    // One button stays beside the title, as before.
    const one = render(<PageHeader title="Cars" action={<Button>Add car</Button>} />).container
    expect(one.querySelector('.page-band--beside')).not.toBeNull()
  })
})

describe('FigureStrip', () => {
  const figures = [
    { label: 'Cost so far', value: '$10,907.08', note: 'Also the break-even' },
    { label: 'Profit', value: <Profit cents={277067} /> },
    { label: 'Expected sale', missing: 'No plan yet' },
  ]

  it('is a list of labels with their figure and one line, and says what is missing in words', () => {
    const { container } = render(<FigureStrip figures={figures} />)
    expect([...container.querySelectorAll('dt')].map((label) => label.textContent)).toEqual([
      'Cost so far',
      'Profit',
      'Expected sale',
    ])
    expect([...container.querySelectorAll('dd')].map((value) => value.textContent)).toEqual([
      '$10,907.08',
      'Also the break-even',
      '+$2,770.67',
      'No plan yet',
    ])
    expect(container.textContent).not.toContain('$0.00')
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the labels in their place while it loads, as it says so', () => {
    const { container } = render(<FigureStrip figures={[{ label: 'Cost so far' }]} loading />)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('Loading…')
    expect(status.hasAttribute('data-loading')).toBe(true)
    expect(container.querySelector('.figure-strip--waiting dt')?.textContent).toBe('Cost so far')
  })

  it('says why it failed, and the focus follows Try again as everywhere', async () => {
    let answer: (error: string | null) => void = () => undefined
    function Part() {
      const [state, setState] = useState<{ loading: boolean; error: string | null }>({
        loading: false,
        error: 'Could not reach the server.',
      })
      answer = (error) => {
        setState({ loading: false, error })
      }
      return (
        <main>
          <h1>The car</h1>
          <FigureStrip
            figures={[{ label: 'Cost so far', value: state.error ? undefined : '$1.00' }]}
            {...state}
            onRetry={() => {
              setState({ loading: true, error: null })
            }}
          />
        </main>
      )
    }
    render(<Part />)
    expect(screen.getByRole('alert').textContent).toContain('Could not reach the server.')
    const retry = () => screen.getByRole('button', { name: 'Try again' })

    retry().focus()
    fireEvent.click(retry())
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    act(() => {
      answer('Still not.')
    })
    expect(document.activeElement).toBe(retry())

    fireEvent.click(retry())
    act(() => {
      answer(null)
    })
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'The car' }))
    })
  })

  it('has one line under the figures when only some of them failed', () => {
    const some = [figures[0] ?? { label: '' }, { label: 'Expected sale', missing: 'Could not load' }]
    const retry = vi.fn()
    const partly = { title: 'Could not load all figures.', error: 'No connection.' }
    const { container, rerender } = render(
      <FigureStrip figures={some} partly={partly} onRetry={retry} />,
    )
    expect(container.querySelector('.figure-strip--waiting')).toBeNull()
    expect(container.querySelector('dd')?.textContent).toBe('$10,907.08')
    const line = container.querySelector('.figure-strip__state--under')
    expect(line?.textContent).toBe('Could not load all figures. No connection.Try again')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)

    rerender(<FigureStrip figures={some} partly="loading" />)
    expect(screen.getByRole('status').className).toContain('figure-strip__state--under')
    expect(container.querySelector('dd')?.textContent).toBe('$10,907.08')
  })
})

describe('a load that failed in the band and in a part under it', () => {
  type State = 'failed' | 'loading' | 'loaded'
  type Place = 'band' | 'section' | 'screen'
  const names: Record<Place, string> = { band: 'The car', section: 'Costs', screen: '' }

  /** A band, a section and the screen around them, each with its own state. */
  function open(states: Partial<Record<Place, State>> = { band: 'failed', section: 'failed' }) {
    let round = 0
    const draw = () => {
      const part = (place: Place) => {
        const state = states[place]
        if (state === 'failed') {
          return <ErrorState title="Could not load" message="" onRetry={() => undefined} />
        }
        return state === 'loading' && <LoadingState />
      }
      return (
        <main>
          <PageHeader title={names.band} below={part('band')} />
          {part('screen')}
          <section key={round} aria-labelledby="costs">
            <h2 id="costs">{names.section}</h2>
            {part('section')}
          </section>
        </main>
      )
    }
    const { container, rerender } = render(draw())
    const within_ = (place: Place) => {
      const element = container.querySelector<HTMLElement>(place === 'band' ? 'header' : place)
      return within(element ?? container)
    }
    return {
      retry: (place: Place) => within_(place).getByRole('button', { name: 'Try again' }),
      become: (changes: Partial<Record<Place, State>>, redrawn = false) => {
        Object.assign(states, changes)
        if (redrawn) round++
        rerender(draw())
      },
    }
  }
  const press = (button: HTMLElement) => {
    button.focus()
    fireEvent.click(button)
  }

  it.each([
    ['section', 'band'],
    ['band', 'section'],
  ] as const)('keeps the focus in the %s, also when the %s says first that it failed', (pressed, other) => {
    const { retry, become } = open()
    press(retry(pressed))
    become({ band: 'loading', section: 'loading' })
    become({ [other]: 'failed' })
    expect(document.activeElement).toBe(document.body)
    become({ [pressed]: 'failed' })
    expect(document.activeElement).toBe(retry(pressed))
  })

  it.each(['section', 'band'] as const)('goes to the heading of the %s once it loaded', async (pressed) => {
    const { retry, become } = open()
    press(retry(pressed))
    become({ band: 'loading', section: 'loading' })
    become({ band: 'loaded', section: 'loaded' })
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: names[pressed] }))
    })
  })

  it('goes to the new button of a section that was drawn anew', () => {
    const { retry, become } = open()
    const before = retry('section')
    press(before)
    become({ band: 'loaded', section: 'loading' })
    become({ section: 'failed' }, true)
    expect(before.isConnected).toBe(false)
    expect(document.activeElement).toBe(retry('section'))
  })

  it('goes from the button of the screen to that of a part, as before', () => {
    const { retry, become } = open({ screen: 'failed' })
    press(within(document.body).getByRole('button', { name: 'Try again' }))
    become({ screen: 'loading' })
    become({ screen: 'loaded', section: 'failed' })
    expect(document.activeElement).toBe(retry('section'))
  })
})

describe('StageChip and StageMark', () => {
  it.each(stages)('say the name of %s, each in its own color', (stage) => {
    const { container } = render(
      <>
        <StageChip stage={stage} />
        <StageMark stage={stage} />
      </>,
    )
    expect([...container.children].map((element) => element.textContent)).toEqual([
      STAGES[stage],
      STAGES[stage],
    ])
    expect(chipCss).toContain(`.stage-chip--${stage} {\n  background: var(--stage-fill-${stage});`)
    expect(markCss).toContain(
      `.stage-mark--${stage}::before {\n  background: var(--stage-mark-${stage});`,
    )
  })
})

describe('StageStrip', () => {
  it('lists the stages in order, with the words it is given, and marks the current one', () => {
    render(
      <StageStrip
        steps={[
          { stage: 'bought', state: 'done', date: 'Oct 22', days: '7 days' },
          { stage: 'shipping', state: 'skipped' },
          { stage: 'repair', state: 'now', date: 'Since Oct 29', days: '23 days' },
          { stage: 'listed', state: 'next' },
          { stage: 'sold', state: 'later' },
        ]}
      />,
    )
    const steps = within(screen.getByRole('list', { name: 'Stages' })).getAllByRole('listitem')
    expect(steps.map((step) => step.textContent.trim())).toEqual([
      'Bought (done) Oct 22, 7 days',
      'Shipping Skipped',
      'Repair Since Oct 29, 23 days',
      'Listed Next',
      'Sold',
    ])
    expect(steps.map((step) => step.getAttribute('aria-current'))).toEqual([
      null,
      null,
      'step',
      null,
      null,
    ])
  })
})

describe('SectionLinks', () => {
  const links = [
    { to: '/cars/5', label: 'Overview' },
    { to: '/cars/5/costs', label: 'Costs', count: 7 },
    { to: '/cars/5/notes', label: 'Notes', count: 0 },
  ]

  it('are links with their own address, and only the open one is current', () => {
    render(<SectionLinks label="Parts of this car" links={links} current="/cars/5/costs" />)
    const nav = screen.getByRole('navigation', { name: 'Parts of this car' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => [
          link.textContent,
          link.getAttribute('href'),
          link.getAttribute('aria-current'),
        ]),
    ).toEqual([
      ['Overview', '/cars/5', null],
      ['Costs 7', '/cars/5/costs', 'page'],
      ['Notes 0', '/cars/5/notes', null],
    ])
  })

  it('open their address, and Back returns', async () => {
    window.history.replaceState(null, '', '/cars/5')
    render(<SectionLinks label="Parts of this car" links={links} current="/cars/5" />)
    fireEvent.click(screen.getByRole('link', { name: 'Costs 7' }))
    expect(window.location.pathname).toBe('/cars/5/costs')
    window.history.back()
    await waitFor(() => {
      expect(window.location.pathname).toBe('/cars/5')
    })
  })
})

describe('Panel', () => {
  it('is named by its heading, with a count and its one action', () => {
    render(
      <Panel title="Offers" count={0} action={<Button variant="quiet">Add offer</Button>}>
        <EmptyLine>No offers yet.</EmptyLine>
      </Panel>,
    )
    const panel = screen.getByRole('region', { name: 'Offers 0' })
    expect(within(panel).getByRole('heading', { level: 2 })).toBeTruthy()
    expect(within(panel).getByRole('button', { name: 'Add offer' })).toBeTruthy()
    expect(within(panel).getByText('No offers yet.').tagName).toBe('P')
  })
})

describe('DataTable', () => {
  const columns = [
    { head: 'Cost', cell: (row: { name: string }) => row.name, total: 'Total so far' },
    { head: 'Plan', amount: true, cell: () => 'Not planned' },
    { head: 'So far', amount: true, cell: () => '$1.00', note: () => 'paid', total: '$2.00' },
  ]
  const rows = [{ name: 'Shipping' }, { name: 'Repairs' }]
  const show = (shown: typeof columns = columns) =>
    render(<DataTable name="Costs" columns={shown} rows={rows} rowKey={({ name }) => name} />)

  it('has a name, a heading row, a name for each row and a total row', () => {
    show()
    const table = screen.getByRole('table', { name: 'Costs' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Cost', 'Plan', 'So far'])
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Shipping', 'Repairs', 'Total so far'])
    const row = within(table).getByRole('row', { name: /Shipping/ })
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['Not planned', '$1.00paid'])
    // The total stands under the amounts it adds up, and a column without one stays empty.
    const total = table.querySelector('tfoot tr')
    expect([...(total?.children ?? [])].map((cell) => cell.textContent)).toEqual([
      'Total so far',
      '',
      '$2.00',
    ])
  })

  it('puts amounts on the right, with their heading and their total', () => {
    const { container } = show()
    expect([...container.querySelectorAll('.table__amount')].map((cell) => cell.textContent)).toEqual(
      ['Plan', 'So far', 'Not planned', '$1.00paid', 'Not planned', '$1.00paid', '', '$2.00'],
    )
  })

  it('has no total row without a total', () => {
    const { container } = show(columns.map((column) => ({ ...column, total: undefined as never })))
    expect(container.querySelector('tfoot')).toBeNull()
  })

  it('can be reached with the keyboard only while it scrolls sideways', () => {
    let measure = () => undefined as unknown
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          measure = callback
        }
        observe() {
          return undefined
        }
        disconnect() {
          return undefined
        }
      },
    )
    const { container } = show()
    const room = container.firstElementChild as HTMLElement
    const wide = (width: number) => {
      Object.defineProperty(room, 'scrollWidth', { value: width, configurable: true })
      Object.defineProperty(room, 'clientWidth', { value: 300, configurable: true })
      act(() => void measure())
    }
    wide(300)
    expect(room.hasAttribute('tabindex')).toBe(false)
    expect(screen.queryByRole('region')).toBeNull()
    wide(500)
    expect(screen.getByRole('region', { name: 'Costs' })).toBe(room)
    expect(room.tabIndex).toBe(0)
    wide(300)
    expect(room.hasAttribute('tabindex')).toBe(false)
  })

  it('opens nothing and has no picture unless it is told to', () => {
    const { container } = show()
    expect(container.querySelector('a, [class*=opens], [class*=wide], [class*=picture]')).toBeNull()
    expect(container.querySelector('.table__name')?.innerHTML).toBe('Shipping')
    fireEvent.click(screen.getByText('Not planned', { selector: 'tr:first-child > td' }))
    expect(window.location.pathname).toBe('/')
  })

  it('opens the address of a row from its name, and with a plain click anywhere in it', () => {
    const { container } = render(
      <DataTable
        name="Costs"
        columns={columns}
        rows={rows}
        rowKey={({ name }) => name}
        to={({ name }) => `/costs/${name}`}
        picture={({ name }) => <i>{name[0]}</i>}
      />,
    )
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/costs/Shipping',
      '/costs/Repairs',
    ])
    expect(container.querySelector('.table__name')?.textContent).toBe('SShipping')

    const cell = within(screen.getByRole('row', { name: /Repairs/ })).getAllByRole('cell')[1]
    if (!cell) throw new Error('No cell')
    fireEvent.click(cell, { metaKey: true })
    expect(window.location.pathname).toBe('/')
    fireEvent.click(cell)
    expect(window.location.pathname).toBe('/costs/Repairs')
    // The link itself does it once, not once more for its row.
    const steps = window.history.length
    fireEvent.click(screen.getByRole('link', { name: 'Shipping' }))
    expect(window.location.pathname).toBe('/costs/Shipping')
    expect(window.history.length).toBe(steps + 1)
    // The total row opens nothing.
    fireEvent.click(screen.getByText('Total so far'))
    expect(window.location.pathname).toBe('/costs/Shipping')
  })
})

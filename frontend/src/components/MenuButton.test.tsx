import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect, useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from './Button.tsx'
import { focusOn } from './focus.ts'
import { MenuButton } from './MenuButton.tsx'
import { Sheet } from './Sheet.tsx'

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

function renderMenu() {
  const chosen = vi.fn()
  render(
    <>
      <MenuButton
        label="More"
        entries={[
          {
            label: 'Move to another stage',
            onSelect: () => {
              chosen('move', document.activeElement)
            },
          },
          { label: 'Edit', to: '/cars/5/edit' },
          {
            label: 'Delete car',
            danger: true,
            onSelect: () => {
              chosen('delete', document.activeElement)
            },
          },
        ]}
      />
      <button type="button">After</button>
      <p>Text</p>
    </>,
  )
  return chosen
}

const more = () => screen.getByRole('button', { name: 'More' })
const entry = (name: string) => screen.getByText(name)
const isOpen = () => more().getAttribute('aria-expanded') === 'true'
const press = (key: string) => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key })
}

describe('MenuButton', () => {
  it('opens ordinary buttons and links right after it, and keeps the focus', () => {
    renderMenu()
    expect(isOpen()).toBe(false)
    expect(screen.queryByRole('list')).toBeNull()
    fireEvent.click(more())
    expect(isOpen()).toBe(true)
    expect(document.activeElement).toBe(more())

    const list = screen.getByRole('list')
    expect(more().nextElementSibling).toBe(list)
    expect(more().getAttribute('aria-controls')).toBe(list.id)
    expect(within(list).getAllByRole('button')).toHaveLength(2)
    expect(within(list).getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/cars/5/edit')
    expect(screen.queryByRole('menu')).toBeNull()
    // Each is a normal Tab stop.
    expect(list.querySelector('[tabindex]')).toBeNull()

    fireEvent.click(more())
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(more())
  })

  it('opens with Down on the first entry, and moves with the arrows, Home and End', () => {
    renderMenu()
    more().focus()
    press('ArrowDown')
    expect(document.activeElement).toBe(entry('Move to another stage'))
    press('ArrowDown')
    expect(document.activeElement).toBe(entry('Edit'))
    press('End')
    expect(document.activeElement).toBe(entry('Delete car'))
    press('ArrowDown')
    expect(document.activeElement).toBe(entry('Delete car'))
    press('ArrowUp')
    expect(document.activeElement).toBe(entry('Edit'))
    press('Home')
    expect(document.activeElement).toBe(entry('Move to another stage'))
  })

  it('goes from its button into the open list with Down and Up', () => {
    renderMenu()
    fireEvent.click(more())
    press('ArrowDown')
    expect(document.activeElement).toBe(entry('Move to another stage'))
    act(() => {
      more().focus()
    })
    press('ArrowUp')
    expect(document.activeElement).toBe(entry('Delete car'))
  })

  it('stays open while the focus is inside, and closes when it leaves', () => {
    renderMenu()
    fireEvent.click(more())
    act(() => {
      entry('Edit').focus()
    })
    act(() => {
      more().focus()
    })
    expect(isOpen()).toBe(true)
    act(() => {
      screen.getByText('After').focus()
    })
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(screen.getByText('After'))
  })

  it('closes with a press outside, and not with one inside or when the window loses the focus', () => {
    renderMenu()
    fireEvent.click(more())
    fireEvent.pointerDown(entry('Delete car'))
    fireEvent.blur(more(), { relatedTarget: null })
    expect(isOpen()).toBe(true)
    fireEvent.pointerDown(screen.getByText('Text'))
    expect(isOpen()).toBe(false)
  })

  it('closes with Escape, and gives the focus back to its button', () => {
    renderMenu()
    more().focus()
    press('ArrowDown')
    press('Escape')
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(more())
  })

  it('takes Escape from a sheet around it only while it is open', () => {
    renderMenu()
    more().focus()
    // fireEvent says false when the browser may not do its own part, which closes the sheet.
    expect(fireEvent.keyDown(more(), { key: 'Escape' })).toBe(true)
    fireEvent.click(more())
    expect(fireEvent.keyDown(more(), { key: 'Escape' })).toBe(false)
  })

  it('has the focus on its button before the action runs', () => {
    const chosen = renderMenu()
    more().focus()
    press('ArrowDown')
    fireEvent.click(entry('Move to another stage'))
    expect(chosen.mock.calls).toEqual([['move', more()]])
    expect(isOpen()).toBe(false)
  })

  it('follows a link, and closes', () => {
    renderMenu()
    fireEvent.click(more())
    fireEvent.click(entry('Edit'))
    expect(window.location.pathname).toBe('/cars/5/edit')
    expect(isOpen()).toBe(false)
  })

  it('opens a sheet that knows where the focus goes back to', () => {
    const openers: (Element | null)[] = []
    function Page() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <MenuButton
            label="More"
            entries={[
              {
                label: 'Expense',
                onSelect: () => {
                  openers.push(document.activeElement)
                  setOpen(true)
                },
              },
            ]}
          />
          {open && (
            <Sheet title="Add expense" onClose={() => undefined}>
              Form
            </Sheet>
          )}
        </>
      )
    }
    render(<Page />)
    fireEvent.click(more())
    fireEvent.click(entry('Expense'))
    expect(screen.getByRole('dialog', { name: 'Add expense' })).toBeTruthy()
    expect(openers).toEqual([more()])
  })

  it('leaves the focus to the screen when the action takes the button away', () => {
    function Page() {
      const [sold, setSold] = useState(true)
      const sell = useRef<HTMLButtonElement>(null)
      useEffect(() => {
        if (!sold) focusOn(sell.current)
      }, [sold])
      if (!sold) return <Button ref={sell}>Mark as sold</Button>
      const undo = () => {
        setSold(false)
      }
      return <MenuButton label="More" entries={[{ label: 'Undo sale', onSelect: undo }]} />
    }
    render(<Page />)
    fireEvent.click(more())
    fireEvent.click(entry('Undo sale'))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mark as sold' }))
  })

  it('keeps the focus while it is busy, and opens nothing', () => {
    render(<MenuButton label="More" busy entries={[{ label: 'Edit', to: '/' }]} />)
    more().focus()
    fireEvent.click(more())
    press('ArrowDown')
    expect(isOpen()).toBe(false)
    expect(more().getAttribute('aria-disabled')).toBe('true')
    expect(more().hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(more())
  })

  it('is not there without entries', () => {
    const { container } = render(<MenuButton label="More" entries={[]} />)
    expect(container.childElementCount).toBe(0)
  })
})

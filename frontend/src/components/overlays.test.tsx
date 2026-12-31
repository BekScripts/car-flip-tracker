import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import buttonCss from './Button.css?raw'
import { Button } from './Button.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { Profit } from './Profit.tsx'
import { useToast, type ToastOptions } from './toast.ts'
import { ToastProvider } from './ToastProvider.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function ToastButton({
  label = 'Delete',
  message = 'Expense deleted',
  options,
}: {
  label?: string
  message?: string
  options?: ToastOptions
}) {
  const showToast = useToast()
  return (
    <Button
      onClick={() => {
        showToast(message, options)
      }}
    >
      {label}
    </Button>
  )
}

const WARNING = 'Payment saved. It is more than the payoff.'

describe('toast', () => {
  it('goes away by itself', () => {
    vi.useFakeTimers()
    render(
      <ToastProvider>
        <ToastButton />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('status').textContent).toBe('Expense deleted')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()

    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('with Undo goes away by itself, later', () => {
    vi.useFakeTimers()
    render(
      <ToastProvider>
        <ToastButton options={{ onUndo: () => Promise.resolve() }} />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDefined()
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('with a warning stays until it is closed', () => {
    vi.useFakeTimers()
    render(
      <ToastProvider>
        <ToastButton label="Save" message={WARNING} options={{ stays: true }} />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    const status = screen.getByRole('status')
    expect(status.textContent).toContain(WARNING)

    fireEvent.click(within(status).getByRole('button', { name: 'Close' }))
    expect(status.textContent).toBe('')
  })

  it('with a warning is replaced by a new one', () => {
    vi.useFakeTimers()
    render(
      <ToastProvider>
        <ToastButton label="Save" message={WARNING} options={{ stays: true }} />
        <ToastButton />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('status').textContent).toBe('Expense deleted')
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('runs Undo, and says so when it fails', async () => {
    const onUndo = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    render(
      <ToastProvider>
        <ToastButton options={{ onUndo }} />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(onUndo).toHaveBeenCalledOnce()
    expect(await screen.findByText('Could not undo. Could not reach the server. Check the connection.')).toBeDefined()
  })
})

/** A screen with its title, and a toast to press with the keyboard. */
function ToastScreen(options: ToastOptions) {
  return (
    <ToastProvider>
      <main>
        <h1>Car</h1>
        <ToastButton options={options} />
      </main>
    </ToastProvider>
  )
}

describe('the focus after a toast', () => {
  it('goes to the title of the screen after Undo', async () => {
    const onUndo = vi.fn(() => Promise.resolve())
    render(<ToastScreen onUndo={onUndo} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const undo = screen.getByRole('button', { name: 'Undo' })
    undo.focus()

    fireEvent.click(undo)

    await waitFor(() => {
      expect(onUndo).toHaveBeenCalledOnce()
    })
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Car' }))
  })

  it('goes to the title of the screen after Close', () => {
    render(<ToastScreen stays />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const close = screen.getByRole('button', { name: 'Close' })
    close.focus()

    fireEvent.click(close)

    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Car' }))
  })
})

describe('a focus that moves', () => {
  /** Closes a toast, and says how the focus came to the title and whether the page scrolled. */
  function closeToast() {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ToastScreen stays />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    const title = screen.getByRole('heading', { level: 1, name: 'Car' })
    expect(document.activeElement).toBe(title)
    expect(focus.mock.contexts.at(-1)).toBe(title)
    expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }])
    return { title, scroll }
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('leaves the page where it is after a tap, as the focus does not show', () => {
    const matches = Object.getOwnPropertyDescriptor(Element.prototype, 'matches')?.value as (
      this: Element,
      selector: string,
    ) => boolean
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
      this: Element,
      selector: string,
    ) {
      // After a tap or a click, the browser shows no ring on the new place.
      return selector === ':focus-visible' ? false : matches.call(this, selector)
    })

    const { scroll } = closeToast()

    expect(scroll).not.toHaveBeenCalled()
  })

  it('scrolls just enough to show it after a key, as the focus shows', () => {
    const { title, scroll } = closeToast()

    expect(scroll).toHaveBeenCalledOnce()
    expect(scroll.mock.contexts[0]).toBe(title)
    expect(scroll.mock.calls[0]).toEqual([{ block: 'nearest' }])
  })
})

function DeleteCar({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [open, setOpen] = useState(true)
  if (!open) return <p>Closed</p>
  return (
    <ConfirmDialog
      title="Delete this car?"
      confirmLabel="Delete car"
      danger
      onCancel={() => {
        setOpen(false)
      }}
      onConfirm={async () => {
        await onConfirm()
        setOpen(false)
      }}
    >
      This cannot be undone.
    </ConfirmDialog>
  )
}

describe('ConfirmDialog', () => {
  it('is a modal dialog named by its title', () => {
    render(<DeleteCar onConfirm={() => Promise.resolve()} />)

    const dialog = screen.getByRole('dialog', { name: 'Delete this car?' })
    expect(dialog).toHaveProperty('open', true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Closed')).toBeDefined()
  })

  it('stays open and says why when the action fails', async () => {
    const onConfirm = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('This car has a loan'))
      .mockResolvedValueOnce(undefined)
    render(<DeleteCar onConfirm={onConfirm} />)

    fireEvent.click(screen.getByRole('button', { name: 'Delete car' }))
    expect((await screen.findByRole('alert')).textContent).toContain('This car has a loan')

    fireEvent.click(screen.getByRole('button', { name: 'Delete car' }))
    expect(await screen.findByText('Closed')).toBeDefined()
  })

  it('keeps the focus on its button while it waits and when it fails, and sends once', async () => {
    let fail: (error: Error) => void = () => undefined
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject
        }),
    )
    render(<DeleteCar onConfirm={onConfirm} />)
    const button = screen.getByRole('button', { name: 'Delete car' })
    button.focus()

    fireEvent.click(button)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button).toHaveProperty('disabled', false)
    fireEvent.click(button)
    expect(onConfirm).toHaveBeenCalledOnce()

    act(() => {
      fail(new Error('This car has a loan'))
    })
    expect((await screen.findByRole('alert')).textContent).toContain('This car has a loan')
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-disabled')).toBe('false')
  })

  it('fills the button that deletes, so it never looks like Cancel beside it', () => {
    render(<DeleteCar onConfirm={() => Promise.resolve()} />)

    expect(screen.getByRole('button', { name: 'Delete car' }).className).toBe(
      'button button--danger-filled',
    )
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toBe(
      'button button--secondary',
    )
  })

  it('leaves a danger button outside a confirmation outlined', () => {
    render(<Button variant="danger">Delete expense</Button>)

    expect(screen.getByRole('button', { name: 'Delete expense' }).className).toBe(
      'button button--danger',
    )
    expect(buttonCss).toMatch(/\.button--danger \{[^}]*border-color: var\(--loss\)/)
    expect(buttonCss).toMatch(/\.button--danger-filled \{[^}]*background: var\(--loss-fill\)/)
  })
})

describe('Profit', () => {
  it.each([
    [125050, '+$1,250.50'],
    [-30000, '−\u2060$300.00'],
    [0, '$0.00'],
  ])('shows %i with a sign, not only a color', (cents, text) => {
    render(<Profit cents={cents} />)
    expect(screen.getByText(text)).toBeDefined()
  })

  it.each([
    [283500, 'Profit +$2,835.00'],
    [-65000, 'Loss \u2212\u2060$650.00'],
    [0, 'Profit $0.00'],
  ])('says the word for %i when asked', (cents, text) => {
    const { container } = render(<Profit cents={cents} word />)
    expect(container.textContent).toBe(text)
  })
})

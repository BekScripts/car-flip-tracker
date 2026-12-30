import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from './Button.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { Profit } from './Profit.tsx'
import { useToast, type ToastOptions } from './toast.ts'
import { ToastProvider } from './ToastProvider.tsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function ToastButton({ options }: { options?: ToastOptions }) {
  const showToast = useToast()
  return (
    <Button
      onClick={() => {
        showToast('Expense deleted', options)
      }}
    >
      Delete
    </Button>
  )
}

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
    expect(await screen.findByText('Could not undo. Could not reach the API.')).toBeDefined()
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
})

describe('Profit', () => {
  it.each([
    [125050, '+$1,250.50'],
    [-30000, '-$300.00'],
    [0, '$0.00'],
  ])('shows %i with a sign, not only a color', (cents, text) => {
    render(<Profit cents={cents} />)
    expect(screen.getByText(text)).toBeDefined()
  })
})

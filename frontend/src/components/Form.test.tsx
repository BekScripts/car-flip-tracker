import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client.ts'
import { formatMoney } from '../format/money.ts'
import { jsonResponse } from '../testing.ts'
import { MoneyField, PercentField, TextField } from './fields.tsx'
import { Form, SubmitButton } from './Form.tsx'

afterEach(() => {
  cleanup()
})

function ExpenseForm({
  onSubmit,
  onAmount = () => undefined,
}: {
  onSubmit: (values: { amount: number | null; vendor: string }) => Promise<void>
  onAmount?: (cents: number | null) => void
}) {
  const [amount, setAmount] = useState<number | null>(null)
  const [apr, setApr] = useState<number | null>(725)
  const [vendor, setVendor] = useState('')
  return (
    <Form onSubmit={() => onSubmit({ amount, vendor })}>
      <MoneyField
        label="Amount"
        name="amount_cents"
        value={amount}
        onChange={(cents) => {
          setAmount(cents)
          onAmount(cents)
        }}
        required
      />
      <PercentField label="APR" name="apr_bps" value={apr} onChange={setApr} />
      <TextField label="Vendor" name="vendor" value={vendor} onChange={setVendor} />
      <SubmitButton>Save</SubmitButton>
    </Form>
  )
}

const amountInput = () => screen.getByLabelText<HTMLInputElement>('Amount')
const type = (input: HTMLElement, value: string) => {
  fireEvent.change(input, { target: { value } })
}

describe('MoneyField', () => {
  it('gives integer cents, and shows how it read the amount', () => {
    const onAmount = vi.fn()
    render(<ExpenseForm onSubmit={() => Promise.resolve()} onAmount={onAmount} />)

    expect(amountInput().inputMode).toBe('decimal')
    type(amountInput(), '$1250.5')
    expect(onAmount).toHaveBeenLastCalledWith(125050)
    expect(amountInput().value).toBe('$1250.5')

    fireEvent.blur(amountInput())
    expect(amountInput().value).toBe('1,250.50')
  })

  it('reads an amount copied from the app and pasted', () => {
    const onAmount = vi.fn()
    render(<ExpenseForm onSubmit={() => Promise.resolve()} onAmount={onAmount} />)

    type(amountInput(), formatMoney(8799900))
    expect(onAmount).toHaveBeenLastCalledWith(8799900)
  })

  it('shows a percentage from basis points', () => {
    render(<ExpenseForm onSubmit={() => Promise.resolve()} />)

    expect(screen.getByLabelText<HTMLInputElement>('APR').value).toBe('7.25')
  })

  it.each(['12abc', '-5', '1.234'])('will not submit %j, and says why next to it', async (text) => {
    const onSubmit = vi.fn(() => Promise.resolve())
    const onAmount = vi.fn()
    render(<ExpenseForm onSubmit={onSubmit} onAmount={onAmount} />)

    type(amountInput(), text)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(onAmount).toHaveBeenLastCalledWith(null)
    const error = await screen.findByText('Enter an amount like 1,250.50')
    expect(amountInput().getAttribute('aria-describedby')).toBe(error.id)
    expect(amountInput().getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(amountInput())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  // A money field takes no negative amount, as before, whether typed with either sign or pasted.
  it.each(['\u22125', formatMoney(-500)])('refuses %j like any negative amount', (text) => {
    const onAmount = vi.fn()
    render(<ExpenseForm onSubmit={() => Promise.resolve()} onAmount={onAmount} />)

    type(amountInput(), text)
    expect(onAmount).toHaveBeenLastCalledWith(null)
    expect(amountInput().validationMessage).toBe('Enter an amount like 1,250.50')
  })
})

describe('Form', () => {
  it('shows each server validation error next to its field', async () => {
    render(
      <ExpenseForm
        onSubmit={() =>
          Promise.reject(
            new ApiError(jsonResponse(422, {}), {
              detail: [
                { loc: ['body', 'vendor'], msg: 'Value error, This vendor is blocked' },
                { loc: ['body', 'car_id'], msg: 'Field required' },
              ],
            }),
          )
        }
      />,
    )

    type(amountInput(), '10')
    type(screen.getByLabelText('Vendor'), 'Copart')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const vendor = screen.getByLabelText('Vendor')
    const error = await screen.findByText('This vendor is blocked')
    expect(vendor.getAttribute('aria-describedby')).toBe(error.id)
    expect(document.activeElement).toBe(vendor)
    // An error for a field that is not in the form goes above it.
    expect(screen.getByRole('alert').textContent).toContain('Car id: Field required.')
    // What was typed stays.
    expect(vendor).toHaveProperty('value', 'Copart')

    type(vendor, 'IAA')
    expect(screen.queryByText('This vendor is blocked')).toBeNull()
  })

  it('explains other failures above the form, and can be sent again', async () => {
    const onSubmit = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(undefined)
    render(<ExpenseForm onSubmit={onSubmit} />)

    type(amountInput(), '10')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Not saved')
    expect(alert.textContent).toContain('Could not reach the server. Check the connection.')

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull()
    })
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('shows that it is saving, and does not send twice', async () => {
    let finish: () => void = () => undefined
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    render(<ExpenseForm onSubmit={onSubmit} />)

    type(amountInput(), '10')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    const saving = await screen.findByRole('button', { name: 'Saving…' })
    expect(saving).toHaveProperty('disabled', true)
    fireEvent.submit(saving)
    expect(onSubmit).toHaveBeenCalledTimes(1)

    finish()
    expect(await screen.findByRole('button', { name: 'Save' })).toBeDefined()
  })
})

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import css from './ZeroBars.css?raw'
import { ZeroBars } from './ZeroBars.tsx'

afterEach(cleanup)

const bar = (label: string, value: number) => ({ label, value, text: `${String(value)} text` })

/** Each row's bar, as its side of the zero line and its place and length, and its zero line. */
function drawn() {
  return screen.getAllByRole('listitem').map((row) => {
    const fill = row.querySelector<HTMLElement>('.zero-bars__fill')
    const zero = row.querySelector<HTMLElement>('.zero-bars__zero')
    return {
      above: fill?.classList.contains('zero-bars__fill--above'),
      left: fill?.style.left,
      right: fill?.style.right,
      width: fill?.style.width,
      zero: zero?.style.left,
    }
  })
}

describe('ZeroBars', () => {
  it('draws a loss the other way from one zero line, on one scale', () => {
    render(<ZeroBars bars={[bar('Jan', 300), bar('Feb', -100), bar('Mar', 0)]} />)
    expect(drawn()).toEqual([
      { above: true, left: '25%', right: '', width: '75%', zero: '25%' },
      { above: false, left: '', right: '75%', width: '25%', zero: '25%' },
      { above: undefined, left: undefined, right: undefined, width: undefined, zero: '25%' },
    ])
  })

  it('keeps the zero line at the left without a loss, and at the right with only losses', () => {
    const { rerender } = render(<ZeroBars bars={[bar('Jan', 200), bar('Feb', 100)]} />)
    expect(drawn().map(({ width, zero }) => [width, zero])).toEqual([
      ['100%', '0%'],
      ['50%', '0%'],
    ])
    rerender(<ZeroBars bars={[bar('Jan', -200), bar('Feb', -100)]} />)
    expect(drawn().map(({ width, zero }) => [width, zero])).toEqual([
      ['100%', '100%'],
      ['50%', '100%'],
    ])
  })

  it('has only the zero line when everything is 0', () => {
    render(<ZeroBars bars={[bar('Jan', 0), bar('Feb', 0)]} />)
    expect(drawn().map(({ width, zero }) => [width, zero])).toEqual([
      [undefined, '0%'],
      [undefined, '0%'],
    ])
  })

  it('says each value once, in text, and hides the bar from screen readers', () => {
    render(<ZeroBars bars={[{ ...bar('Jan', -5), details: '1 car sold' }]} />)
    const row = screen.getByRole('listitem')
    expect(row.textContent).toBe('Jan -5 text 1 car sold')
    const track = row.querySelector('.zero-bars__track')
    expect(track?.getAttribute('aria-hidden')).toBe('true')
    expect(track?.textContent).toBe('')
  })

  it('has one neutral color on both sides, so nothing depends on it', () => {
    const colors = [...css.matchAll(/\.zero-bars__fill[^{]*\{[^}]*?background: ([^;]+);/g)]
    expect(colors.map((match) => match[1])).toEqual(['var(--muted)'])
  })
})

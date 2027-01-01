import { describe, expect, it } from 'vitest'
import { formatDate, formatDayDate, formatMoment, formatShortDate } from './date.ts'
import { formatDollars, formatMoney, formatProfit, parseMoney } from './money.ts'
import { formatPercent, parsePercent } from './percent.ts'

describe('parseMoney', () => {
  it.each([
    ['1,250.50', 125050],
    ['$1250', 125000],
    ['  $ 1,250.5 ', 125050],
    ['0', 0],
    ['-0', 0],
    ['.5', 50],
    ['5.', 500],
    ['007', 700],
    // Values that come out wrong when multiplied by 100 as floats.
    ['1.15', 115],
    ['4.35', 435],
    ['1,234,567.89', 123456789],
    ['90071992547409.91', Number.MAX_SAFE_INTEGER],
    ['-12.34', -1234],
    ['-$1,250', -125000],
    ['−$3', -300],
  ])('reads %j', (text, cents) => {
    expect(parseMoney(text)).toBe(cents)
  })

  it.each([
    '', ' ', '$', '.', '-', 'abc', '12abc', '1.234', '12,50', '1,25', '1,2345', ',500', '1.250,50',
    '1 250', '1e3', '--5', '$-', '$$5', '5$', 'NaN', 'Infinity', '90071992547409.92',
  ])('refuses %j', (text) => {
    expect(parseMoney(text)).toBeNull()
  })
})

describe('the minus sign', () => {
  it('is the true minus, joined to the amount so no line breaks between them', () => {
    // U+2060, the word joiner: a browser may otherwise break between − and $.
    expect(formatMoney(-300)).toBe('\u2212\u2060$3.00')
    expect(formatMoney(-8799900)).toBe('\u2212\u2060$87,999.00')
    expect(formatProfit(-300)).toBe('\u2212\u2060$3.00')
    expect(formatProfit(-8799900)).toBe('\u2212\u2060$87,999.00')
    expect(formatPercent(-350)).toBe('\u22123.5%')
  })

  it('leaves amounts that are not negative as they were', () => {
    expect(formatMoney(8799900)).toBe('$87,999.00')
    expect(formatProfit(8799900)).toBe('+$87,999.00')
    expect(formatProfit(0)).toBe('$0.00')
  })

  it.each([
    ['\u2212\u2060$87,999.00', -8799900],
    ['  \u2212\u2060$3.00 ', -300],
    ['$87,999.00', 8799900],
  ])('reads %j, as copied from the app and pasted', (pasted, cents) => {
    expect(parseMoney(pasted)).toBe(cents)
  })

  it('reads back every negative amount it shows', () => {
    for (const cents of [-5, -300, -8799900, -123456789012]) {
      expect(parseMoney(formatMoney(cents))).toBe(cents)
      expect(parseMoney(formatProfit(cents))).toBe(cents)
    }
  })

  it.each([
    ['-$3', '-3.5%'],
    ['\u2212$3', '\u22123.5%'],
  ])('may be typed as %j or %j', (money, percent) => {
    expect(parseMoney(money)).toBe(-300)
    expect(parsePercent(percent)).toBe(-350)
  })
})

describe('formatMoney', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [125050, '$1,250.50'],
    [-300, '−\u2060$3.00'],
    [-5, '−\u2060$0.05'],
    [123456789012, '$1,234,567,890.12'],
    [Number.MAX_SAFE_INTEGER, '$90,071,992,547,409.91'],
  ])('shows %i', (cents, text) => {
    expect(formatMoney(cents)).toBe(text)
    expect(parseMoney(text)).toBe(cents)
  })

  it.each([12.5, NaN, Infinity])('refuses %d, which is not whole cents', (cents) => {
    expect(() => formatMoney(cents)).toThrow(RangeError)
  })
})

describe('formatProfit', () => {
  it.each([
    [125050, '+$1,250.50'],
    [-30000, '−\u2060$300.00'],
    [0, '$0.00'],
  ])('shows %i with its sign', (cents, text) => {
    expect(formatProfit(cents)).toBe(text)
  })
})

describe('formatDollars', () => {
  it.each([
    [654500, '$6,545'],
    [0, '$0'],
    [654550, '$6,545.50'],
  ])('shows %i', (cents, text) => {
    expect(formatDollars(cents)).toBe(text)
  })
})

describe('percentages', () => {
  it.each([
    ['7.25', 725],
    ['7.25%', 725],
    ['7 %', 700],
    ['0', 0],
    ['-3.5%', -350],
  ])('reads %j', (text, basisPoints) => {
    expect(parsePercent(text)).toBe(basisPoints)
  })

  it.each(['', '%', '7.255', '7,25', 'seven'])('refuses %j', (text) => {
    expect(parsePercent(text)).toBeNull()
  })

  it.each([
    [725, '7.25%'],
    [750, '7.5%'],
    [700, '7%'],
    [1000, '10%'],
    [10000, '100%'],
    [5, '0.05%'],
    [0, '0%'],
    [-1234, '−12.34%'],
  ])('shows %i', (basisPoints, text) => {
    expect(formatPercent(basisPoints)).toBe(text)
  })
})

describe('formatDate', () => {
  it('shows the same day in every timezone', () => {
    expect(formatDate('2026-12-31')).toBe('Dec 31, 2026')
    expect(formatDate('2027-01-01')).toBe('Jan 1, 2027')
  })

  it.each(['', '12/31/2026', '2026-12-31T23:00:00Z', '2026-13-01'])('refuses %j', (text) => {
    expect(() => formatDate(text)).toThrow(RangeError)
  })
})

describe('formatMoment', () => {
  it('shows the day and time in the time zone given, in summer and winter', () => {
    // Some versions have another space before AM and PM.
    const shown = (time: string, zone: string) => formatMoment(time, zone).replace(/\s/g, ' ')
    expect(shown('2027-01-01T02:05:00.123456Z', 'America/New_York')).toBe('Dec 31, 2026, 9:05 PM')
    expect(shown('2026-07-01T02:05:00Z', 'America/New_York')).toBe('Jun 30, 2026, 10:05 PM')
    expect(shown('2026-07-01T12:00:00Z', 'Asia/Tokyo')).toBe('Jul 1, 2026, 9:00 PM')
  })
})

describe('formatDayDate', () => {
  it('starts with the day of the week', () => {
    expect(formatDayDate('2026-12-30')).toBe('Wednesday, Dec 30, 2026')
    expect(formatDayDate('2027-01-01')).toBe('Friday, Jan 1, 2027')
    expect(() => formatDayDate('2026-13-01')).toThrow(RangeError)
  })
})

describe('formatShortDate', () => {
  it.each([
    // Across New Year, and on the same day.
    ['2027-01-04', '2026-12-31', 'Jan 4'],
    ['2026-12-30', '2027-01-01', 'Dec 30'],
    ['2027-01-01', '2027-01-01', 'Jan 1'],
    // The last day without the year, and the first with it, both ways.
    ['2027-06-30', '2027-01-01', 'Jun 30'],
    ['2027-07-01', '2027-01-01', 'Jul 1, 2027'],
    ['2026-07-05', '2027-01-01', 'Jul 5'],
    ['2026-07-04', '2027-01-01', 'Jul 4, 2026'],
    ['2028-01-01', '2027-01-01', 'Jan 1, 2028'],
  ])('shows %s on %s as %s', (date, today, shown) => {
    expect(formatShortDate(date, today)).toBe(shown)
  })

  it('refuses what is not a date', () => {
    expect(() => formatShortDate('2026-13-01', '2027-01-01')).toThrow(RangeError)
  })
})

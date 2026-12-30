import { describe, expect, it } from 'vitest'
import { returnBasisPoints } from './results.ts'

describe('returnBasisPoints', () => {
  it.each([
    [150000, 1000000, 1500],
    [120000, 1030000, 1165],
    // 1/8 of a basis point rounds down, and a half rounds up, away from 0 when negative.
    [1, 80000, 0],
    [1, 20000, 1],
    [-1, 20000, -1],
    [-50000, 1000000, -500],
    [0, 1000000, 0],
  ])('is %i / %i in basis points: %i', (profit, cost, basisPoints) => {
    expect(returnBasisPoints(profit, cost)).toBe(basisPoints)
  })

  it('is empty when the total cost is 0', () => {
    expect(returnBasisPoints(5000, 0)).toBeNull()
  })
})

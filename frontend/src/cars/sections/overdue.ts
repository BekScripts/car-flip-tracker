import type { LoanDetail } from '../../api/loans.ts'

/** "on the whole loan, for 2 cars" when the loan is for more cars than this one. */
export function onWholeLoan(loan: LoanDetail): string | null {
  const cars = loan.cars.length
  return cars > 1 ? `on the whole loan, for ${String(cars)} cars` : null
}

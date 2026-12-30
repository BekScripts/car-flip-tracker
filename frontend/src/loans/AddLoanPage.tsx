import { useLocation, useSearchParams } from 'wouter'
import { fetchCars } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { createLoan } from '../api/loans.ts'
import { ButtonLink } from '../components/Button.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { EmptyState, LoadedState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { PURCHASED_STAGES } from '../domain/stages.ts'
import { newLoan } from './draft.ts'
import { LoanForm } from './LoanForm.tsx'
import './loans.css'

/** Add a loan for one car, or split it over more. Opened with ?car= from a car page. */
export default function AddLoanPage() {
  const [, navigate] = useLocation()
  const showToast = useToast()
  const [params] = useSearchParams()
  const from = params.get('car')
  // Only bought cars can be in a loan.
  const cars = useLoad('cars for a loan', async (signal) =>
    (await fetchCars('', signal)).filter((car) => PURCHASED_STAGES.includes(car.stage)),
  )
  return (
    <>
      <PageHeader
        title="Add a loan"
        back={from ? { to: `/cars/${from}`, label: 'Car' } : { to: '/loans', label: 'Loans' }}
      />
      <LoadedState result={cars}>
        {(bought) =>
          bought.length === 0 ? (
            <EmptyState
              title="No bought cars yet"
              action={<ButtonLink to="/cars/new">Add a car</ButtonLink>}
            >
              A loan is for one or more cars you bought.
            </EmptyState>
          ) : (
            <LoanForm
              cars={bought}
              start={newLoan(bought.some((car) => String(car.id) === from) ? Number(from) : null)}
              onSubmit={async (input) => {
                const loan = await save(() => createLoan(input))
                navigate(`/loans/${String(loan.id)}`, { replace: true })
                showToast(`Added the loan from ${loan.lender}`)
              }}
            />
          )
        }
      </LoadedState>
    </>
  )
}

import { useLocation } from 'wouter'
import { fetchCars } from '../api/cars.ts'
import { save, useLoad } from '../api/data.ts'
import { fetchLoan, updateLoan } from '../api/loans.ts'
import { useStillShown } from '../components/own-sheet.ts'
import { PageHeader } from '../components/PageHeader.tsx'
import { LoadedForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { PURCHASED_STAGES } from '../domain/stages.ts'
import { loanFormOf } from './draft.ts'
import { LoanForm } from './LoanForm.tsx'
import './loans.css'

/** Fix a loan's terms or cars. Its payments stay, and every figure is worked out again. */
export default function EditLoanPage({ params }: { params: Record<string, string | undefined> }) {
  const id = params.id ?? ''
  const [, navigate] = useLocation()
  const stillShown = useStillShown()
  const showToast = useToast()
  const loaded = useLoad(`edit loan ${id}`, async (signal) => {
    const [loan, cars] = await Promise.all([fetchLoan(id, signal), fetchCars('', signal)])
    // Only bought cars can be in a loan.
    return { loan, cars: cars.filter((car) => PURCHASED_STAGES.includes(car.stage)) }
  })
  const back = { to: `/loans/${id}`, label: loaded.data?.loan.lender ?? 'Loan' }
  return (
    <>
      <PageHeader title="Edit loan" back={back} />
      {/* Filled in again only when another loan is opened, not after every save. */}
      <LoadedForm key={id} result={loaded}>
        {({ loan, cars }) => (
          <LoanForm
            cars={cars}
            start={loanFormOf(loan)}
            editing
            onSubmit={async (input) => {
              await save(() => updateLoan(loan.id, input))
              // Left while it saves, wherever the owner went by now stays.
              if (stillShown()) navigate(`/loans/${String(loan.id)}`, { replace: true })
              showToast('Saved the loan')
            }}
          />
        )}
      </LoadedForm>
    </>
  )
}

import type { ComponentType } from 'react'
import { fetchCar, type CarDetail } from '../api/cars.ts'
import { useLoad } from '../api/data.ts'
import { ButtonLink } from '../components/Button.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { LoadedState } from '../components/States.tsx'
import { carName } from '../domain/cars.ts'
import { CarBid } from './sections/CarBid.tsx'
import { CarCosts } from './sections/CarCosts.tsx'
import { CarDetails } from './sections/CarDetails.tsx'
import { CarLoans } from './sections/CarLoans.tsx'
import { CarResults } from './sections/CarResults.tsx'
import { CarSummary } from './sections/CarSummary.tsx'
import { DeleteCar } from './sections/DeleteCar.tsx'
import { NextStep } from './sections/NextStep.tsx'
import { StageTracker } from './sections/StageTracker.tsx'
import './cars.css'

/**
 * The parts of the car page, top to bottom. Each is its own file in sections/, so a new part only
 * adds a file and a line here.
 */
const SECTIONS: readonly ComponentType<{ car: CarDetail }>[] = [
  CarSummary,
  NextStep,
  CarBid,
  CarResults,
  CarCosts,
  CarLoans,
  StageTracker,
  CarDetails,
  DeleteCar,
]

export default function CarPage({ params }: { params: Record<string, string | undefined> }) {
  const id = params.id ?? ''
  const car = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
  return (
    <>
      <PageHeader
        title={car.data ? carName(car.data) : 'Car'}
        back={{ to: '/cars', label: 'Cars' }}
        action={
          car.data && (
            <ButtonLink to={`/cars/${id}/edit`} variant="secondary">
              Edit
            </ButtonLink>
          )
        }
      />
      <LoadedState result={car}>
        {(data) => SECTIONS.map((Section, i) => <Section key={i} car={data} />)}
      </LoadedState>
    </>
  )
}

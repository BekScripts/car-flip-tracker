import { PageHeader } from './components/PageHeader.tsx'
import { EmptyState } from './components/States.tsx'

export default function HomePage() {
  return (
    <>
      <PageHeader title="Home" />
      <EmptyState title="Nothing here yet">
        Your cars, their costs and your profit will show up here.
      </EmptyState>
    </>
  )
}

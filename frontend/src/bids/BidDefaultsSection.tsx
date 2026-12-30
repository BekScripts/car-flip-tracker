import { useState } from 'react'
import { fetchBidDefaults, saveBidDefaults, type BidDefaults } from '../api/bids.ts'
import { save, useLoad } from '../api/data.ts'
import { Form, SubmitButton } from '../components/Form.tsx'
import { List, ListRow } from '../components/List.tsx'
import { LoadedState } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { FeeAndTargetFields } from './BidCalculator.tsx'
import { defaultsOf, draftOf } from './draft.ts'

/** The fees and target profit that new estimates start from, and the way to the calculator. */
export function BidDefaultsSection() {
  const defaults = useLoad('bid defaults', fetchBidDefaults)
  return (
    <section className="section" aria-labelledby="bidding-title">
      <h2 id="bidding-title">Bidding</h2>
      {/* Only these words, which also name the link. */}
      <List>
        <ListRow to="/bid" title="Bid calculator" />
      </List>
      <p className="account">
        New estimates start from these. Estimates already saved for a car keep their own.
      </p>
      <LoadedState result={defaults}>{(data) => <DefaultsForm defaults={data} />}</LoadedState>
    </section>
  )
}

function DefaultsForm({ defaults }: { defaults: BidDefaults }) {
  const showToast = useToast()
  const [draft, setDraft] = useState(() => draftOf(defaults))
  return (
    <Form
      onSubmit={async () => {
        await save(() => saveBidDefaults(defaultsOf(draft)))
        showToast('Saved the bidding defaults')
      }}
    >
      <FeeAndTargetFields draft={draft} onChange={setDraft} />
      <SubmitButton>Save defaults</SubmitButton>
    </Form>
  )
}

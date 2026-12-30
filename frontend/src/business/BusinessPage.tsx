import { useLoad } from '../api/data.ts'
import { fetchOverheadYear } from '../api/overhead.ts'
import { List, ListRow } from '../components/List.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import { formatMoney } from '../format/money.ts'

/** The business as a whole, beyond single cars. */
export default function BusinessPage() {
  const overhead = useLoad('overhead year null', (signal) => fetchOverheadYear(null, signal))
  return (
    <>
      <PageHeader title="Business" />
      <List>
        <ListRow
          to="/business/overhead"
          title="Overhead"
          subtitle="Insurance, rent, tools and other costs not tied to one car"
          value={overhead.data && formatMoney(overhead.data.total_cents)}
          note={overhead.data && String(overhead.data.year)}
        />
      </List>
    </>
  )
}

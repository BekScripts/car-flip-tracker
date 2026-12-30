import { useId } from 'react'
import { Button } from '../components/Button.tsx'

/**
 * The year shown, with the one before and after it. Never past this year. The year keeps its
 * place in the middle whether or not there is a next one.
 */
export function YearPicker({
  shown,
  thisYear,
  onChange,
}: {
  shown: number
  /** Null while it is not known: then there is no next year. */
  thisYear: number | null
  /** Null is this year. */
  onChange: (year: number | null) => void
}) {
  const earlierId = useId()
  const next = shown + 1
  return (
    <div className="year-picker" role="group" aria-label="Year">
      <Button
        id={earlierId}
        variant="quiet"
        onClick={() => {
          onChange(shown - 1)
        }}
      >
        ‹ {shown - 1}
      </Button>
      <strong aria-current="true">{shown}</strong>
      {thisYear !== null && shown < thisYear && (
        <Button
          variant="quiet"
          onClick={() => {
            // This button goes away at this year, so the keyboard goes on from the earlier one
            // instead of starting again at the top of the page.
            if (next === thisYear) document.getElementById(earlierId)?.focus()
            onChange(next === thisYear ? null : next)
          }}
        >
          {next} ›
        </Button>
      )}
    </div>
  )
}

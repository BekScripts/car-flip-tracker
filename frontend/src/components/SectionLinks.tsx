import { Link } from 'wouter'
import './SectionLinks.css'

export interface SectionLink {
  to: string
  label: string
  /** How many things are in it. */
  count?: number
}

/**
 * The sections of one thing, such as a car. They are links with their own address, so Back, a
 * reload and a new tab work. The screen says which one is `current`, by its address, because the
 * first one is often the start of the others.
 */
export function SectionLinks({
  label,
  links,
  current,
}: {
  /** What the sections are of, such as "Parts of this car". */
  label: string
  links: readonly SectionLink[]
  current: string
}) {
  return (
    <nav className="section-links" aria-label={label}>
      {links.map(({ to, label: name, count }) => (
        <Link
          key={to}
          to={to}
          className="section-links__link"
          aria-current={to === current ? 'page' : undefined}
        >
          <span>
            {name}
            {count !== undefined && (
              <>
                {' '}
                <span className="section-links__count">{count}</span>
              </>
            )}
          </span>
        </Link>
      ))}
    </nav>
  )
}

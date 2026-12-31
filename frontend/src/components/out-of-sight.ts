import { createContext } from 'react'

/**
 * True around parts that load while they are hidden, below a LoadingState of their own. Theirs
 * show nothing, so only one "Loading…" is there.
 */
export const OutOfSight = createContext(false)

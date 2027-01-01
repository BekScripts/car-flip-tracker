import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Link } from 'wouter'
import { Button } from './Button.tsx'
import './MenuButton.css'

/** An entry goes to a screen (`to`) or does something (`onSelect`). */
export type MenuEntry = {
  label: string
  /** For deleting: in the loss color and apart from the others. Put it last. */
  danger?: boolean
} & ({ to: string; onSelect?: never } | { to?: never; onSelect: () => void })

/**
 * A button that opens a short list of ordinary buttons and links right after it, such as "Add" and
 * "More". Tab goes through them, and the list closes when the focus leaves. Without entries there is
 * no button.
 *
 * Choosing an entry first puts the focus on the button, so a sheet that opens gives it back there.
 * When the action takes the button itself away, the screen decides where the focus goes, as in
 * docs/design/system.md under "Focus".
 */
export function MenuButton({
  label,
  entries,
  busy = false,
}: {
  label: string
  entries: readonly MenuEntry[]
  /** While something from the list is being saved: it keeps the focus and opens nothing. */
  busy?: boolean
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const startInside = useRef(false)
  const listId = useId()
  const shown = open && !busy && entries.length > 0

  useLayoutEffect(() => {
    if (!shown) return
    const place = () => {
      if (list.current) keepInside(list.current)
    }
    place()
    if (startInside.current) items()[0]?.focus()
    startInside.current = false
    // A press outside does not always move the focus: Safari gives it to no button, and plain text
    // takes none.
    const pressed = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', pressed)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('pointerdown', pressed)
      window.removeEventListener('resize', place)
    }
  }, [shown])

  if (entries.length === 0) return null

  function items() {
    return [...(list.current?.querySelectorAll<HTMLElement>('a, button') ?? [])]
  }

  function handleKey(event: ReactKeyboardEvent) {
    if (event.key === 'ArrowDown' && !shown) {
      if (busy) return
      event.preventDefault()
      startInside.current = true
      setOpen(true)
      return
    }
    if (!shown) return
    if (event.key === 'Escape') {
      // Not also the sheet around it, which the browser would close.
      event.preventDefault()
      setOpen(false)
      button.current?.focus()
      return
    }
    const all = items()
    const at = all.findIndex((item) => item === document.activeElement)
    const to = {
      ArrowDown: Math.min(at + 1, all.length - 1),
      // From the button, to the last one.
      ArrowUp: at === -1 ? all.length - 1 : Math.max(at - 1, 0),
      Home: 0,
      End: all.length - 1,
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    all[to]?.focus()
  }

  function handleBlur(event: ReactFocusEvent) {
    // Without a next element, the focus went to nothing, such as when Safari presses an entry or
    // another window opens. Closing then would take the entry away before it is pressed.
    const next = event.relatedTarget
    if (next instanceof Node && !root.current?.contains(next)) setOpen(false)
  }

  function choose(entry: MenuEntry) {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
    entry.onSelect?.()
  }

  return (
    <div ref={root} className="menu" onKeyDown={handleKey} onBlur={handleBlur}>
      <Button
        ref={button}
        variant="secondary"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-disabled={busy || undefined}
        onClick={(event) => {
          if (busy) return
          // Safari does not do this by itself, and the keys need it.
          event.currentTarget.focus({ preventScroll: true })
          setOpen(!shown)
        }}
      >
        {label}
      </Button>
      {shown && (
        <ul ref={list} id={listId} className="menu__list" role="list">
          {entries.map((entry) => {
            const look = entry.danger === true ? 'menu__entry menu__entry--danger' : 'menu__entry'
            const press = () => {
              choose(entry)
            }
            return (
              <li key={entry.label}>
                {entry.to !== undefined ? (
                  <Link to={entry.to} className={look} onClick={press}>
                    {entry.label}
                  </Link>
                ) : (
                  <button type="button" className={look} onClick={press}>
                    {entry.label}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Moves the list sideways, as little as it takes to keep it in the window or in its sheet. */
function keepInside(list: HTMLElement) {
  const room = 8
  list.style.left = '0'
  const bounds = (list.closest('dialog') ?? document.documentElement).getBoundingClientRect()
  const { left, right } = list.getBoundingClientRect()
  const over = Math.max(0, right - (bounds.right - room))
  const shift = Math.min(over, left - (bounds.left + room))
  list.style.left = `${String(-shift)}px`
}

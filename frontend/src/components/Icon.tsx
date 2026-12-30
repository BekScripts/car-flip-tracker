import { ICONS, type IconName } from './icons.ts'
import './Icon.css'

/** A 20px line icon, by name or by path. Always next to words, so screen readers skip it. */
export function Icon(props: { name: IconName } | { path: string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={'name' in props ? ICONS[props.name] : props.path} />
    </svg>
  )
}

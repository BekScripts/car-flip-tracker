import { useRef, type Ref } from 'react'
import { Button } from '../components/Button.tsx'
import type { IconName } from '../components/icons.ts'

/**
 * The button that lets the phone ask where files come from: the camera, the photo library or its
 * files. Several can be chosen at once.
 */
export function FilePicker({
  label,
  accept,
  icon = 'camera',
  onChoose,
  ref,
}: {
  label: string
  /** Such as "image/*,application/pdf". */
  accept: string
  icon?: IconName
  onChoose: (files: File[]) => void
  ref?: Ref<HTMLButtonElement>
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button ref={ref} variant="secondary" icon={icon} onClick={() => input.current?.click()}>
        {label}
      </Button>
      {/* The button stands for it, for everyone. It has no name, so a form around it skips it. */}
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])]
          // So that the same file can be chosen again, and nothing holds on to it.
          event.target.value = ''
          if (files.length > 0) onChoose(files)
        }}
      />
    </>
  )
}

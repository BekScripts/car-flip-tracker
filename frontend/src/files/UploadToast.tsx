import { useEffect } from 'react'
import { useToast } from '../components/toast.ts'
import { onEnded, takeUnsaid } from './uploads.ts'
import { countOf, notAdded } from './words.ts'

/** Says how the files ended that were sent while no open sheet showed them. */
export function UploadToast() {
  const showToast = useToast()
  useEffect(() => {
    const held = takeUnsaid()
    if (held > 0) {
      const files = countOf(held, ['file', 'files'])
      showToast(
        `Your login ended, so ${files} ${held === 1 ? 'was' : 'were'} not added. Open the car to try again.`,
        { stays: true },
      )
    }
    return onEnded(({ place, saved, failed, gone }) => {
      const total = saved + failed
      if (gone) {
        showToast(`${place.gone} ${notAdded(failed, total, place.words)}.`, { stays: true })
      } else if (failed > 0) {
        const what = notAdded(failed, total, place.words)
        showToast(`${what} to ${place.name}. ${place.tryAgain}`, { stays: true })
      } else {
        showToast(`Added ${countOf(saved, place.words)} to ${place.name}`)
      }
    })
  }, [showToast])
  return null
}

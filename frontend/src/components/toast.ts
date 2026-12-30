import { createContext, useContext } from 'react'

export interface ToastOptions {
  /** Adds an Undo button. If it fails, the toast says so. */
  onUndo?: () => Promise<void>
}

export type ShowToast = (message: string, options?: ToastOptions) => void

export const ToastContext = createContext<ShowToast | null>(null)

/**
 * Returns a function that shows a short message at the bottom of the screen. A new one replaces
 * the last. An open sheet covers it, so close the sheet first.
 */
export function useToast(): ShowToast {
  const showToast = useContext(ToastContext)
  if (!showToast) throw new Error('useToast needs a ToastProvider around it')
  return showToast
}

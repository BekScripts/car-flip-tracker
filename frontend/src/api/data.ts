import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { ApiError, describeError } from './client.ts'

// How screens load and save. Each API module exports typed functions built on getJson and sendJson:
//
//   export const fetchCar = async (id: string, signal: AbortSignal) =>
//     (await getJson(`/api/cars/${id}`, signal)) as Car
//
//   const car = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
//   await save(() => updateCar(id, changes)) // everything on screen loads again

const reloads = new Set<() => void>()

export interface Loaded<T> {
  /** The last data that loaded. It stays while loading again, and when loading again fails. */
  data: T | undefined
  error: string | null
  loading: boolean
  reload: () => void
}

/**
 * Load data when the component appears, when the key changes, and after every save.
 * The key must name everything the load function depends on.
 */
export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    key: string
    attempt: number
    data: T | undefined
    error: string | null
  } | null>(null)

  const loadNow = useEffectEvent(load)

  useEffect(() => {
    const controller = new AbortController()
    loadNow(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setResult({ key, attempt, data, error: null })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setResult((previous) => ({
          key,
          attempt,
          data: previous?.key === key ? previous.data : undefined,
          error: describeError(error),
        }))
      })
    return () => {
      controller.abort()
    }
  }, [key, attempt])

  const reload = useCallback(() => {
    setAttempt((n) => n + 1)
  }, [])

  useEffect(() => {
    reloads.add(reload)
    return () => {
      reloads.delete(reload)
    }
  }, [reload])

  const current = result?.key === key ? result : null
  const loading = current?.attempt !== attempt
  return { data: current?.data, error: loading ? null : current.error, loading, reload }
}

/** Run a request that changes data, then load everything on screen again. */
export async function save<T>(send: () => Promise<T>): Promise<T> {
  try {
    const result = await send()
    reloadAll()
    return result
  } catch (error) {
    // Without an answer from the API, the change may still have been saved.
    if (!(error instanceof ApiError)) reloadAll()
    throw error
  }
}

function reloadAll() {
  for (const reload of reloads) reload()
}

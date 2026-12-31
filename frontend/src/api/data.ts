import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { today } from '../format/date.ts'
import { ApiError, describeError } from './client.ts'

// How screens load and save. Each API module exports typed functions built on getJson and sendJson:
//
//   export const fetchCar = async (id: string, signal: AbortSignal) =>
//     (await getJson(`/api/cars/${id}`, signal)) as Car
//
//   const car = useLoad(`car ${id}`, (signal) => fetchCar(id, signal))
//   await save(() => updateCar(id, changes)) // everything on screen loads again
//   const start = useFormStart(car)          // what a form starts from, once it is up to date
//
// Everything on screen also loads again when the app comes back into view after a while: see
// comeBack below.

/** Away for at least this long, everything on screen loads again. */
const AWAY_MS = 5 * 60_000

/** Everything that is asked for at the same time. The same key in one round is one request. */
interface Round {
  /** Because the app came back into view. */
  back: boolean
  requests: Map<string, SharedRequest>
}

interface SharedRequest {
  asOf: number
  answer: Promise<unknown>
  controller: AbortController
  users: number
}

const newRound = (back = false): Round => ({ back, requests: new Map() })

const reloads = new Set<(round: Round) => void>()
/** How often everything was asked for again, so that an older answer is known to be one. */
let changes = 0
/** Saves on their way. Each one makes what is on screen out of date. */
let sending = 0
/** Parts on screen still loading again since the app came back. */
let comingBack = 0
/** Parts on screen that could not be loaded again then. They still show what they had. */
let leftBehind = 0

const listeners = new Set<() => void>()
function listen(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function tell() {
  for (const listener of listeners) listener()
}

export interface Loaded<T> {
  /** The last data that loaded. It stays while loading again, and when loading again fails. */
  data: T | undefined
  error: string | null
  loading: boolean
  /** Which time of loading everything this answer belongs to. Only for useFormStart. */
  asOf: number
  reload: () => void
}

/**
 * Load data when the component appears, when the key changes, after every save, and when the app
 * comes back into view after a while. Never while the app is in the background: then it waits.
 * The key must name everything the load function depends on.
 */
export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [round, setRound] = useState(newRound)
  const [result, setResult] = useState<{
    key: string
    round: Round
    asOf: number
    data: T | undefined
    error: string | null
  } | null>(null)

  const loadNow = useEffectEvent(load)

  useEffect(() => {
    let leave: (() => void) | undefined
    const stopWaiting = whenVisible(() => {
      const request = join(round, key, (signal) => loadNow(signal))
      const { asOf } = request
      let left = false
      leave = () => {
        left = true
        request.leave()
      }
      request.answer
        .then((data) => {
          if (!left) setResult({ key, round, asOf, data, error: null })
        })
        .catch((error: unknown) => {
          if (left) return
          setResult((previous) => ({
            key,
            round,
            asOf,
            data: previous?.key === key ? previous.data : undefined,
            error: describeError(error),
          }))
        })
    })
    return () => {
      stopWaiting()
      leave?.()
    }
  }, [key, round])

  const reload = useCallback(() => {
    setRound(newRound())
  }, [])

  useEffect(() => {
    reloads.add(setRound)
    return () => {
      reloads.delete(setRound)
    }
  }, [])

  const current = result?.key === key ? result : null
  const loading = current?.round !== round

  // In an effect, so that it ends once the answer is on screen.
  const back = loading && round.back
  useEffect(() => {
    if (!back) return
    comingBack++
    tell()
    return () => {
      comingBack--
      tell()
    }
  }, [back])
  const behind = !loading && round.back && current.error !== null
  useEffect(() => {
    if (!behind) return
    leftBehind++
    tell()
    return () => {
      leftBehind--
      tell()
    }
  }, [behind])

  return {
    data: current?.data,
    error: loading ? null : current.error,
    loading,
    asOf: current?.asOf ?? -1,
    reload,
  }
}

/** Asks, or waits for the answer another part of the screen asked for in the same round. */
function join<T>(round: Round, key: string, load: (signal: AbortSignal) => Promise<T>) {
  const { requests } = round
  let request = requests.get(key)
  if (request === undefined) {
    const controller = new AbortController()
    request = { asOf: changes, answer: load(controller.signal), controller, users: 0 }
    requests.set(key, request)
  }
  const shared = request
  // Answered or given up, nobody can join it any more.
  const close = () => {
    if (requests.get(key) === shared) requests.delete(key)
  }
  shared.answer.then(close, close)
  shared.users++
  return {
    asOf: shared.asOf,
    answer: shared.answer as Promise<T>,
    leave: () => {
      shared.users--
      if (shared.users > 0) return
      close()
      shared.controller.abort()
    },
  }
}

/** Run a request that changes data, then load everything on screen again. */
export async function save<T>(send: () => Promise<T>): Promise<T> {
  sending++
  tell()
  try {
    const result = await send()
    reloadAll()
    return result
  } catch (error) {
    // Without an answer from the API, the change may still have been saved.
    if (!(error instanceof ApiError)) reloadAll()
    throw error
  } finally {
    // After asking again, so that no form starts in between.
    sending--
    tell()
  }
}

/**
 * Load everything on screen again after something changed that no form had to wait for, such as
 * the last of some photos that were sent. For anything else, use save.
 */
export function loadAgain() {
  reloadAll()
}

function reloadAll(back = false) {
  changes++
  tell()
  const round = newRound(back)
  for (const reload of reloads) reload(round)
}

/**
 * What a form starts from: the data once it is up to date, and the same from then on, so that
 * loading again never replaces what is typed. Undefined until then: while it is being loaded
 * again, while a save is on its way, and when it could not be loaded. Show that in its place.
 *
 * With `duringSaves`, it does not wait for a save on its way. Only for a form that keeps a save of
 * its own data apart by itself.
 */
export function useFormStart<T>(
  { data, error, loading, asOf }: Loaded<T>,
  { duringSaves = false } = {},
): T | undefined {
  const [start, setStart] = useState<{ data: T } | null>(null)
  // Once started, nothing about a save or a new answer matters any more.
  const upToDate = useSyncExternalStore(
    listen,
    () => start !== null || (asOf === changes && (duringSaves || sending === 0)),
  )
  if (start === null && upToDate && !loading && error === null && data !== undefined) {
    setStart({ data })
  }
  return start?.data
}

/**
 * Whether everything on screen is loading again because the app came back into view, or whether a
 * part of it could not be, until that part loads after all.
 */
export function useComingBack(): 'loading' | 'failed' | null {
  return useSyncExternalStore(listen, () =>
    comingBack > 0 ? 'loading' : leftBehind > 0 ? 'failed' : null,
  )
}

const beforeLoading = new Set<() => void>()
/** Runs it each time before everything loads again because the app came back. */
export function onComingBack(run: () => void): () => void {
  beforeLoading.add(run)
  return () => {
    beforeLoading.delete(run)
  }
}

/** Load everything on screen again as when the app comes back, such as after that failed. */
export function loadLatest() {
  for (const run of beforeLoading) run()
  reloadAll(true)
}

// Coming back into view. A phone keeps the app open for days, so what is on screen can be from
// yesterday. There is no timer: nothing loads again while the app stays open or is out of view.

/** Since when the app is out of view, and the day it was then. Null while it is in view. */
let away: { since: number; day: string } | null = null
const waiting = new Set<() => void>()

/** Runs it now, or once the app is in view. Returns a function that takes it back. */
function whenVisible(run: () => void): () => void {
  if (document.visibilityState !== 'hidden') {
    run()
    return () => undefined
  }
  waiting.add(run)
  return () => {
    waiting.delete(run)
  }
}

function goAway() {
  away ??= { since: Date.now(), day: today() }
}

/** The browser can report one return in more than one way. Only the first counts. */
function comeBack() {
  if (document.visibilityState === 'hidden') return
  const left = away
  away = null
  const waited = [...waiting]
  waiting.clear()
  if (left !== null && (Date.now() - left.since >= AWAY_MS || today() !== left.day)) {
    // What waited is asked for with everything else.
    loadLatest()
  } else {
    for (const run of waited) run()
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') goAway()
  else comeBack()
})
// Leaving for another site and coming back to the same page, from the back/forward cache.
window.addEventListener('pagehide', goAway)
window.addEventListener('pageshow', comeBack)

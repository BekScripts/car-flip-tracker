import { useLayoutEffect, useSyncExternalStore } from 'react'
import { ApiError } from '../api/client.ts'
import { loadAgain } from '../api/data.ts'
import { MAX_FILE_BYTES, putFile, type SavedFile } from '../api/files.ts'
import { shrink } from './shrink.ts'

// Photos and PDFs on their way to the server. They live here and not in a component, so closing a
// sheet or opening another screen does not stop them. They are not in save() of api/data.ts either:
// every form would wait for a slow one.
//
//   addFiles(files, { list, place })   // chosen: made smaller at once, sent once there is a place
//   sendTo(list, place)                // the expense they belong to is saved now
//   const uploads = useUploads()       // all of them, to pick from by list or by place
//
// One photo is made smaller at a time, and one file is sent at a time, in the whole app. Nothing is
// kept when the page is loaded anew.

/** Where files are sent, and how to speak of it. */
export interface Place {
  /** Such as /api/expenses/1/files. Also what tells one place from another. */
  address: string
  carId: number
  /** One, and more than one: "receipt" and "receipts". */
  words: readonly [one: string, many: string]
  /** What they are added to: "$45.00 for parts". */
  name: string
  /** Said when it was deleted meanwhile: "The expense was deleted." */
  gone: string
  /** Where to try again: "Open the expense to try again." */
  tryAgain: string
}

export interface Upload {
  /** Made once, when the file is chosen. The server never adds the same key twice. */
  key: string
  /** The form it was chosen in. */
  list: string
  /** Null until the expense it belongs to is saved. */
  place: Place | null
  name: string
  /** Of what is sent, once that is known. */
  size: number
  isPdf: boolean
  /** The tiny picture of a photo that this browser could open. */
  picture: string | null
  /** Made smaller, or known to be sent as it is. */
  ready: boolean
  state: 'waiting' | 'sending' | 'saved' | 'failed'
  /** Why it failed. */
  problem: string | null
  /** Whether trying again can help. */
  canRetry: boolean
  /** Tried again, so its button stays in place meanwhile. */
  retried: boolean
  saved: SavedFile | null
}

/** What was sent to one place since it last had nothing to send. */
export interface Run {
  total: number
  /** Saved or not. */
  done: number
  saved: number
}

/** How a run ended, for whoever is not looking at it. */
export interface Ended {
  place: Place
  saved: number
  failed: number
  /** What it was sent to is not there any more. */
  gone: boolean
}

interface State {
  uploads: readonly Upload[]
  runs: Readonly<Record<string, Run>>
}

const NOTHING: State = { uploads: [], runs: {} }
let state = NOTHING
/** What is sent. Of a photo that was made smaller only that, so the original does not stay. */
const contents = new Map<string, Blob>()
/** The key that a saved file was sent with, so that its row stays the same row. */
const keys = new Map<number, string>()

const listeners = new Set<() => void>()
function set(next: Partial<State>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}
function listen(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const read = () => state

const find = (key: string) => state.uploads.find((upload) => upload.key === key)
function change(which: (upload: Upload) => boolean, changes: Partial<Upload>) {
  set({ uploads: state.uploads.map((each) => (which(each) ? { ...each, ...changes } : each)) })
}
const isAt = (address: string) => (upload: Upload) => upload.place?.address === address
/** Still to be sent, or being sent. */
export const isActive = ({ state: now, place }: Upload) =>
  place !== null && (now === 'waiting' || now === 'sending')

export function useUploads(): State {
  return useSyncExternalStore(listen, read)
}

/** The saved files that are not in the list yet, because it has not loaded again. */
export function savedMeanwhile(files: readonly SavedFile[], uploads: readonly Upload[]) {
  const known = new Set(files.map(({ id }) => id))
  return uploads.flatMap(({ saved }) => (saved !== null && !known.has(saved.id) ? [saved] : []))
}

/** The key a row is known by, the same before and after its file is saved. */
export const rowKey = (file: SavedFile) => keys.get(file.id) ?? `file ${String(file.id)}`

const tooLarge = `This file is larger than ${String(MAX_FILE_BYTES / 1024 ** 2)} MB.`

/** Take the files that were chosen in a form. They are sent once they have a place. */
export function addFiles(files: readonly File[], to: { list: string; place: Place | null }) {
  const added = files.map((file): Upload => {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
    const key = crypto.randomUUID()
    contents.set(key, file)
    return {
      ...to,
      key,
      name: file.name,
      size: file.size,
      isPdf,
      picture: null,
      ready: false,
      state: 'waiting',
      problem: null,
      canRetry: true,
      retried: false,
      saved: null,
    }
  })
  set({ uploads: [...state.uploads, ...added] })
  if (to.place !== null) begin(to.place.address, added.length)
  void makeSmaller()
}

/** The files of a form have a place now. Says how many there are. */
export function sendTo(list: string, place: Place): number {
  const mine = (upload: Upload) => upload.list === list && upload.place === null
  const files = state.uploads.filter(mine)
  if (files.length === 0) return 0
  begin(place.address, files.filter((upload) => upload.state === 'waiting').length)
  change(mine, { place })
  void sendNext()
  return files.length
}

/** Count what is going to be sent to a place. Counts anew when nothing was on its way there. */
function begin(address: string, count: number) {
  const run = state.runs[address]
  const goesOn = run !== undefined && run.done < run.total
  const before = goesOn ? run : { total: 0, done: 0, saved: 0 }
  set({ runs: { ...state.runs, [address]: { ...before, total: before.total + count } } })
}

let shrinking = false

async function makeSmaller() {
  if (shrinking) return
  shrinking = true
  try {
    for (;;) {
      const next = state.uploads.find((upload) => !upload.ready)
      if (next === undefined) return
      await prepare(next)
      void sendNext()
    }
  } finally {
    shrinking = false
  }
}

/** On its own, so that nothing holds on to the original when it is done. */
async function prepare({ key, isPdf }: Upload) {
  const original = contents.get(key)
  const small = isPdf || original === undefined ? null : await shrink(original)
  // Taken away meanwhile.
  if (find(key) === undefined) return
  if (small !== null) contents.set(key, small.jpeg)
  const size = contents.get(key)?.size ?? 0
  change((upload) => upload.key === key, { ready: true, picture: small?.picture ?? null, size })
  if (size > MAX_FILE_BYTES) fail(key, tooLarge, { canRetry: false })
}

let sending: { key: string; controller: AbortController } | null = null
/** Something was sent since everything was last loaded. */
let sentSome = false

async function sendNext() {
  if (sending !== null) return
  const next = state.uploads.find((upload) => upload.state === 'waiting' && isActive(upload))
  // In the order they were chosen in: one that is still being made smaller goes first.
  if (next?.ready !== true || next.place === null) return
  const { key, place } = next
  const file = contents.get(key)
  if (file === undefined) return
  const mine = { key, controller: new AbortController() }
  sending = mine
  sentSome = true
  change((upload) => upload.key === key, { state: 'sending' })
  try {
    const saved = await putFile(place.address, key, file, next.name, mine.controller.signal)
    // Taken back meanwhile, such as when the login ended.
    if (!isStill(mine)) return
    sending = null
    contents.delete(key)
    keys.set(saved.id, key)
    change((upload) => upload.key === key, { state: 'saved', saved })
    finish(place, { saved: 1 })
  } catch (error) {
    if (!isStill(mine)) return
    sending = null
    if (error instanceof ApiError && error.status === 404) allGone(place)
    else fail(key, describe(error), { canRetry: !isTooLarge(error) })
  }
  void sendNext()
}

/** Asked again after waiting, when it can have changed. */
const isStill = (mine: { key: string }) => sending === mine

const isTooLarge = (error: unknown) => error instanceof ApiError && error.status === 413

/** In plain words. Any answer that does not say so can come after the file was saved. */
function describe(error: unknown): string {
  // nginx refuses one far over the limit by itself, without a sentence.
  if (isTooLarge(error)) return tooLarge
  if (error instanceof ApiError) {
    // The app does not show what a 5xx says.
    if (error.status === 503) return 'The server is busy. Try again in a moment.'
    if (error.status < 500) return error.message
  }
  return 'No clear answer from the server, so it may be saved already. Try again does not add it twice.'
}

function fail(key: string, problem: string, { canRetry = true } = {}) {
  const upload = find(key)
  if (upload === undefined) return
  if (!canRetry) contents.delete(key)
  change((each) => each.key === key, { state: 'failed', problem, canRetry })
  if (isActive(upload) && upload.place !== null) finish(upload.place)
}

/** What the files belong to was deleted, so none of them can be added any more. */
function allGone(place: Place) {
  const waiting = state.uploads.filter((each) => isAt(place.address)(each) && isActive(each))
  for (const { key } of waiting) contents.delete(key)
  change((upload) => isAt(place.address)(upload) && upload.state !== 'saved', {
    state: 'failed',
    problem: place.gone,
    canRetry: false,
  })
  finish(place, { count: waiting.length })
}

/** One or more are done, saved or not. */
function finish(place: Place, { count = 1, saved = 0 } = {}) {
  const run = state.runs[place.address]
  if (run !== undefined) {
    const done = Math.min(run.total, run.done + count)
    const next = { ...run, done, saved: run.saved + saved }
    set({ runs: { ...state.runs, [place.address]: next } })
    if (done === run.total) end(place)
  }
  // Once, when nothing is left to send anywhere.
  if (!sentSome || state.uploads.some(isActive)) return
  sentSome = false
  loadAgain()
}

const watched = new Map<string, number>()
const endings = new Set<(ended: Ended) => void>()

/** Tell those who listen how it ended, unless an open sheet already shows it. */
function end(place: Place) {
  if (watched.has(place.address)) return
  forgetRun(place.address)
  const here = state.uploads.filter(isAt(place.address))
  const failed = here.filter((upload) => upload.state === 'failed')
  const gone = failed.some((upload) => upload.problem === place.gone)
  if (gone) forgetGone(place.address)
  const saved = here.filter((upload) => upload.state === 'saved').length
  if (failed.length + saved === 0) return
  for (const listener of endings) listener({ place, saved, failed: failed.length, gone })
}

/** Runs it when files were sent to a place that no open sheet shows. */
export function onEnded(run: (ended: Ended) => void): () => void {
  endings.add(run)
  return () => {
    endings.delete(run)
  }
}

/**
 * While the component is on screen, it shows by itself how the files of this place are doing.
 * With `tellAfter`, those that failed are told once more when it goes.
 */
export function useWatching(address: string, { tellAfter = false } = {}) {
  useLayoutEffect(() => {
    watched.set(address, (watched.get(address) ?? 0) + 1)
    return () => {
      const count = (watched.get(address) ?? 1) - 1
      if (count > 0) {
        watched.set(address, count)
        return
      }
      watched.delete(address)
      if (tellAfter) tellFailed(address)
      forgetGone(address)
      if (!state.uploads.some((each) => isAt(address)(each) && isActive(each))) forgetRun(address)
    }
  }, [address, tellAfter])
}

/** Tell what failed when nothing is on its way there any more, unless an open sheet shows it. */
export function tellFailed(address: string) {
  const here = state.uploads.filter(isAt(address))
  const failed = here.find((upload) => upload.state === 'failed')
  // One that is still on its way tells it by itself.
  if (failed?.place && !here.some(isActive)) end(failed.place)
}

/** Send one that failed again, with the same key. */
export function retry(key: string) {
  const upload = find(key)
  if (upload?.state !== 'failed' || !upload.canRetry || upload.place === null) return
  change((each) => each.key === key, { state: 'waiting', problem: null, retried: true })
  begin(upload.place.address, 1)
  void sendNext()
}

/** Take one away. When it is just being sent, it can still arrive. Then it shows with the others. */
export function remove(key: string) {
  const upload = find(key)
  if (upload === undefined) return
  const active = isActive(upload)
  drop((each) => each.key === key)
  if (active && upload.place !== null) finish(upload.place)
  void sendNext()
}

function drop(which: (upload: Upload) => boolean) {
  const going = state.uploads.filter(which)
  if (going.length === 0) return
  for (const { key } of going) {
    contents.delete(key)
    stopSending(key)
  }
  set({ uploads: state.uploads.filter((upload) => !going.includes(upload)) })
}

function stopSending(key: string) {
  if (sending?.key !== key) return
  const { controller } = sending
  sending = null
  controller.abort()
}

function forgetGone(address: string) {
  const here = state.uploads.filter(isAt(address))
  if (here.some((each) => each.problem === each.place?.gone)) {
    drop(isAt(address))
  }
}

/** A form that was closed without saving. Says how many files it had. */
export function forgetList(list: string): number {
  const mine = (upload: Upload) => upload.list === list && upload.place === null
  const count = state.uploads.filter(mine).length
  drop(mine)
  return count
}

/** What was deleted, together with everything that belongs to it. */
export function forgetPlaces(which: (place: Place) => boolean) {
  drop((upload) => upload.place !== null && which(upload.place))
  void sendNext()
}

/** The list has loaded: what is in it does not need to be shown from here any more. */
export function forgetSaved(ids: readonly number[]) {
  const known = new Set(ids)
  const busy = new Set(state.uploads.filter(isActive).map(({ place }) => place?.address))
  drop(({ saved, place }) => saved !== null && known.has(saved.id) && !busy.has(place?.address))
}

/** A saved file was deleted from its place. */
export function forgetFile(id: number, address: string) {
  drop(({ saved }) => saved?.id === id)
  if (!state.uploads.some((each) => isAt(address)(each) && isActive(each))) forgetRun(address)
}

/** Nothing more is sent to a place, as before deleting it. What was not saved stays, as failed. */
export function holdBack(address: string) {
  giveUp(isAt(address), 'Sending was stopped. Try again does not add it twice.')
  void sendNext()
}

function giveUp(which: (upload: Upload) => boolean, problem: string) {
  const held = state.uploads.filter((upload) => which(upload) && isActive(upload))
  if (held.length === 0) return
  for (const { key } of held) stopSending(key)
  change((upload) => held.includes(upload), { state: 'failed', problem })
  for (const { place } of held) forgetRun(place?.address)
}

function forgetRun(address: string | undefined) {
  set({
    runs: Object.fromEntries(Object.entries(state.runs).filter(([each]) => each !== address)),
  })
}

// The login. Files are only ever sent for the user who chose them.

let user: string | null = null
let unsaid = 0

/** The API says that nobody is logged in any more. */
export function loginEnded() {
  const waiting = state.uploads.filter(isActive).length
  giveUp(() => true, 'Your login ended meanwhile. Try again does not add it twice.')
  unsaid += waiting
}

/** Call it before anything is shown to this user. Another user's files are forgotten. */
export function loggedInAs(email: string) {
  if (user !== null && user !== email) forgetAll()
  user = email
}

/** Logged out by hand, or someone else logged in. */
export function forgetAll() {
  drop(() => true)
  set(NOTHING)
  keys.clear()
  sentSome = false
  unsaid = 0
  user = null
}

/** How many files the end of a login held back, once. */
export function takeUnsaid(): number {
  const count = unsaid
  unsaid = 0
  return count
}

import { getJson, sendJson } from './client.ts'

/** A dated note of a car. */
export interface Note {
  id: number
  /** Plain text with line breaks. Never HTML. */
  body: string
  created_at: string
  /**
   * The same as created_at until the text is changed. Sent back exactly as it came, to change or
   * delete what is on the screen. A Date would cut its microseconds.
   */
  updated_at: string
}

export interface NoteList {
  /** To show the times in, such as "America/New_York". */
  time_zone: string
  /** Newest first. */
  notes: Note[]
}

/** The API's limit, counted in whole characters, so an emoji is one. */
export const MAX_NOTE_LENGTH = 4000

/** Of a car in any stage. */
export const fetchNotes = async (carId: number, signal: AbortSignal) =>
  (await getJson(`/api/cars/${String(carId)}/notes`, signal)) as NoteList

/** Add a note, dated now. Sent again with the same key, it is never added twice. */
export const addNote = async (carId: number, key: string, body: string) =>
  (await sendJson('POST', `/api/cars/${String(carId)}/notes`, { key, body })) as Note

/** Replace the text of the note as it was. A 409 when it was changed meanwhile. */
export const changeNote = async (carId: number, note: Note, body: string) =>
  (await sendJson('PUT', `/api/cars/${String(carId)}/notes/${String(note.id)}`, {
    body,
    updated_at: note.updated_at,
  })) as Note

/** Delete the note as it was, for good. A 409 when it was changed meanwhile. */
export const deleteNote = async (carId: number, note: Note) => {
  const query = new URLSearchParams({ updated_at: note.updated_at }).toString()
  await sendJson('DELETE', `/api/cars/${String(carId)}/notes/${String(note.id)}?${query}`)
}

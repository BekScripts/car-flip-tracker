import { sendFile, sendJson } from './client.ts'

/** A photo or PDF as the API has it. A photo is always a JPEG there. */
export interface SavedFile {
  id: number
  media_type: 'image/jpeg' | 'application/pdf'
  size_bytes: number
  /** In pixels, only for a photo. */
  width: number | null
  height: number | null
  original_name: string
  created_at: string
}

/** The API's limit for one upload. Larger ones are not sent. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024

/**
 * Add one photo or PDF at an address such as /api/expenses/1/files. Sent again with the same key,
 * it is never added twice.
 */
export const putFile = async (
  address: string,
  key: string,
  file: Blob,
  name: string,
  signal: AbortSignal,
) => (await sendFile(`${address}/${key}`, file, name, signal)) as SavedFile

export const deleteFile = async (id: number) => {
  await sendJson('DELETE', `/api/files/${String(id)}`)
}

export const fileUrl = (id: number) => `/api/files/${String(id)}`
/** The small version, only of a photo. */
export const smallFileUrl = (id: number) => `/api/files/${String(id)}/small`

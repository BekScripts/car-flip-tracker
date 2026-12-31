import { useState, type ReactNode } from 'react'
import { fileUrl, smallFileUrl, type SavedFile } from '../api/files.ts'
import { Icon } from '../components/Icon.tsx'
import { formatSize } from '../format/size.ts'
import { isActive, remove, retry, rowKey, type Upload } from './uploads.ts'
import './files.css'

interface FileRowsProps {
  /** What the API has. */
  files: readonly SavedFile[]
  /** What is on its way there, or failed. */
  uploads: readonly Upload[]
  /** Opens a photo. A PDF downloads. Without it, the rows open nothing. */
  onOpen?: (file: SavedFile) => void
  onDelete?: (file: SavedFile) => void
}

/** Photos and PDFs, a row for each: the saved ones, then those on their way. */
export function FileRows({ files, uploads, onOpen, onDelete }: FileRowsProps) {
  const known = new Set(files.map(({ id }) => id))
  const all: { key: string; file?: SavedFile; upload?: Upload }[] = [
    ...files.map((file) => ({ key: rowKey(file), file })),
    ...uploads
      .filter(({ saved }) => saved === null || !known.has(saved.id))
      .map((upload) => ({ key: upload.key, file: upload.saved ?? undefined, upload })),
  ]
  if (all.length === 0) return null
  return (
    <ul className="list" role="list">
      {all.map(({ key, file, upload }) => (
        // One kind of row for both, so that its button keeps the focus once the file is saved.
        <FileRow
          key={key}
          file={file}
          upload={upload}
          onOpen={onOpen}
          onDelete={onDelete}
        />
      ))}
    </ul>
  )
}

function FileRow({
  file,
  upload,
  onOpen,
  onDelete,
}: {
  file: SavedFile | undefined
  upload: Upload | undefined
} & Pick<FileRowsProps, 'onOpen' | 'onDelete'>) {
  const name = file?.original_name ?? upload?.name ?? ''
  const isPdf = file ? file.media_type === 'application/pdf' : upload?.isPdf === true
  const size = formatSize(file?.size_bytes ?? upload?.size ?? 0)
  const picture = file ? (isPdf ? null : smallFileUrl(file.id)) : (upload?.picture ?? null)
  const failed = file === undefined && upload?.state === 'failed'
  const doing =
    file !== undefined || upload === undefined || !isActive(upload)
      ? null
      : upload.state === 'sending'
        ? 'Sending…'
        : 'Waiting'
  const opens = file !== undefined && onOpen !== undefined
  const details = [isPdf && 'PDF', size, doing, opens && isPdf && 'Download']
  const content = (
    <>
      <Picture key={picture} address={picture} icon={isPdf ? 'file' : 'camera'} />
      <span className="file__text">
        <span className="file__name">{name}</span>
        <span className="file__details">{details.filter(Boolean).join(' · ')}</span>
        {failed && <span className="file__problem">Not added. {upload.problem}</span>}
      </span>
    </>
  )
  return (
    <li className="file">
      {opens ? <Opens file={file} isPdf={isPdf} onOpen={onOpen} content={content} /> : (
        <div className="file__main">{content}</div>
      )}
      <span className="file__actions">
        {upload !== undefined && file === undefined && upload.canRetry && (failed || upload.retried) && (
          // Busy and not gone while it is sent again, so that it keeps the focus.
          <button
            type="button"
            className="button button--quiet"
            aria-label={`Try again: ${name}`}
            aria-disabled={!failed}
            onClick={() => {
              retry(upload.key)
            }}
          >
            Try again
          </button>
        )}
        {(file === undefined || onDelete !== undefined) && (
          <button
            type="button"
            className="button button--quiet file__delete"
            aria-label={`${file ? 'Delete' : 'Remove'} ${name}`}
            onClick={() => {
              if (file) onDelete?.(file)
              else if (upload) remove(upload.key)
            }}
          >
            {file ? 'Delete' : 'Remove'}
          </button>
        )}
      </span>
    </li>
  )
}

function Opens({
  file,
  isPdf,
  onOpen,
  content,
}: {
  file: SavedFile
  isPdf: boolean
  onOpen: (file: SavedFile) => void
  content: ReactNode
}) {
  if (isPdf) {
    return (
      <a className="file__main file__main--opens" href={fileUrl(file.id)} download>
        {content}
      </a>
    )
  }
  return (
    <button
      type="button"
      className="file__main file__main--opens"
      onClick={() => {
        onOpen(file)
      }}
    >
      {content}
    </button>
  )
}

/** The small picture, or an icon in the same room when there is none or it does not load. */
function Picture({ address, icon }: { address: string | null; icon: 'file' | 'camera' }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className="file__picture">
      {address === null || broken ? (
        <Icon name={icon} />
      ) : (
        <img
          src={address}
          alt=""
          loading="lazy"
          onError={() => {
            setBroken(true)
          }}
        />
      )}
    </span>
  )
}

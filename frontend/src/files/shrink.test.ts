import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shrink } from './shrink.ts'

// jsdom neither opens nor draws pictures, so this is a stand-in for the browser. What a real one
// makes of a photo was looked at in Chromium and WebKit, see the pull request of #143.

let photo: { width: number; height: number } | 'cannot be opened'
let jpeg: Blob | null
let drawn: { width: number; height: number }[]
let openAddresses: Set<string>
let images: { emptied: string[] }[]
let closed: number
let blank: boolean

beforeEach(() => {
  jpeg = new Blob(['small'], { type: 'image/jpeg' })
  drawn = []
  images = []
  closed = 0
  blank = false
  openAddresses = new Set()
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null
      onerror: ((reason: Error) => void) | null = null
      naturalWidth = 0
      naturalHeight = 0
      constructor() {
        images.push(this)
      }
      set src(_: string) {
        queueMicrotask(() => {
          if (photo === 'cannot be opened') this.onerror?.(new Error('Not a picture'))
          else {
            this.naturalWidth = photo.width
            this.naturalHeight = photo.height
            this.onload?.()
          }
        })
      }
      emptied: string[] = []
      removeAttribute(name: string) {
        this.emptied.push(name)
      }
    },
  )
  vi.stubGlobal('createImageBitmap', () =>
    Promise.resolve({
      ...(photo as object),
      close: () => {
        closed++
      },
    }),
  )
  URL.createObjectURL = () => {
    openAddresses.add('blob:1')
    return 'blob:1'
  }
  URL.revokeObjectURL = (address) => {
    openAddresses.delete(address)
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return {
      fillRect: vi.fn(),
      getImageData: () => ({ data: [0, 0, 0, 255, blank ? 0 : 9, 0, 0, 255] }),
      drawImage: () => {
        drawn.push({ width: this.width, height: this.height })
      },
    } as unknown as RenderingContext
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => {
    done(jpeg)
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,tiny')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const original = new Blob(['original'], { type: 'image/jpeg' })

describe('shrink', () => {
  it('makes a photo at most 2560px, and a tiny picture for its row', async () => {
    photo = { width: 3000, height: 4000 }

    expect(await shrink(original)).toEqual({ jpeg, picture: 'data:image/jpeg;base64,tiny' })
    expect(drawn).toEqual([
      { width: 1920, height: 2560 },
      { width: 120, height: 160 },
    ])
  })

  it('never makes a photo larger, and keeps at least 1 pixel of a very wide one', async () => {
    photo = { width: 800, height: 600 }
    await shrink(original)
    expect(drawn[0]).toEqual({ width: 800, height: 600 })

    drawn = []
    photo = { width: 20000, height: 2 }
    await shrink(original)
    expect(drawn[0]).toEqual({ width: 2560, height: 1 })
  })

  it.each([
    ['cannot be opened, such as HEIC in Chrome', () => (photo = 'cannot be opened')],
    ['has too many pixels to unpack', () => (photo = { width: 12000, height: 9000 })],
    ['does not become a JPEG', () => (jpeg = null)],
    ['comes out in one color, such as a cut one in Safari', () => (blank = true)],
    ['becomes another type', () => (jpeg = new Blob(['x'], { type: 'image/png' }))],
  ])('gives nothing for one that %s', async (_, arrange) => {
    photo = { width: 3000, height: 4000 }
    arrange()

    expect(await shrink(original)).toBeNull()
  })

  it('does not unpack one with too many pixels', async () => {
    photo = { width: 12000, height: 9000 }
    await shrink(original)
    expect(drawn).toEqual([])
  })

  it('lets go of the original in every case', async () => {
    for (photo of [{ width: 3000, height: 4000 }, 'cannot be opened'] as const) {
      await shrink(original)
      expect(openAddresses.size).toBe(0)
      expect(images.at(-1)?.emptied).toEqual(['src'])
    }
    expect(closed).toBeGreaterThan(0)
  })
})

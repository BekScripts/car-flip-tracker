/** The longest side, as the server keeps it. */
const MAX_SIDE = 2560
/** More than the server takes. Unpacking one could be too much for a phone. */
const MAX_PIXELS = 50_000_000
/** The picture in a row, sharp on a phone. */
const PICTURE_SIDE = 160

export interface Shrunk {
  jpeg: Blob
  /** A tiny version, as an address for an <img>. */
  picture: string
}

/**
 * Makes a photo smaller before it is sent: upright, at most 2560px, on white where it is
 * transparent, as a JPEG with nothing else of the original in it. Null when this browser cannot
 * open it, such as a HEIC in Chrome, or when it is too large to unpack: then send it as it is.
 *
 * A picture of one color counts as not opened: Safari makes a black one of a photo that is cut off,
 * and an empty one when it runs out of memory. The server tells whether the photo is good.
 *
 * One at a time, because an unpacked photo takes 4 bytes for each pixel.
 */
export async function shrink(file: Blob): Promise<Shrunk | null> {
  const address = URL.createObjectURL(file)
  const image = new Image()
  let unpacked: ImageBitmap | null = null
  const canvases: HTMLCanvasElement[] = []
  const draw = (from: CanvasImageSource, width: number, height: number, side: number) => {
    const scale = Math.min(1, side / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvases.push(canvas)
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('No canvas')
    context.imageSmoothingQuality = 'high'
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(from, 0, 0, canvas.width, canvas.height)
    return canvas
  }
  try {
    // Tells the size before the photo is unpacked. Not drawn from: Chrome keeps every photo that was
    // drawn from an <img> unpacked, about 50 MB for each, but not one that is closed.
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = address
    })
    const pixels = image.naturalWidth * image.naturalHeight
    if (pixels === 0 || pixels > MAX_PIXELS) return null
    // Turned upright.
    unpacked = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const large = draw(unpacked, unpacked.width, unpacked.height, MAX_SIDE)
    unpacked.close()
    const picture = draw(large, large.width, large.height, PICTURE_SIDE)
    if (isBlank(picture)) return null
    const jpeg = await new Promise<Blob | null>((resolve) => {
      large.toBlob(resolve, 'image/jpeg', 0.9)
    })
    if (jpeg?.type !== 'image/jpeg') return null
    return { jpeg, picture: picture.toDataURL('image/jpeg', 0.7) }
  } catch {
    return null
  } finally {
    // Right now, not once the browser gets to it: the next photo needs the room.
    unpacked?.close()
    image.onload = null
    image.onerror = null
    image.removeAttribute('src')
    URL.revokeObjectURL(address)
    for (const canvas of canvases) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

function isBlank(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas
    .getContext('2d')
    ?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] }
  return data.every((value, i) => value === data[i % 4])
}

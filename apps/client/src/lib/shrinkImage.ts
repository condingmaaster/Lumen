// "Bilder beim Hochladen verkleinern" (Discord's image compression on upload): a big picture goes up at most
// 2560 px on its longest side, re-encoded, and a JPEG photo without its hidden data (camera, place) — less to
// store on the server. Anything moving (GIF, animated PNG/WebP), unreadable or too huge for a canvas stays as
// it is (a JPEG then with its hidden data).

const MAX_SIDE = 2560
const QUALITY = 0.85
/** Below this a picture that already fits stays untouched (re-encoding would gain little). */
const SMALL = 1_500_000

/**
 * Animated PNG (an "acTL" chunk before the picture data) and animated WebP (the animation bit in its VP8X
 * header) would lose their motion: read the file's own structure, not just a search in the first bytes.
 */
async function animated(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (file.type === 'image/webp') return tag(12) === 'VP8X' && (bytes[20] & 0x02) !== 0
  // PNG: 8 bytes signature, then chunks of [length 4][type 4][data][crc 4] up to the first IDAT.
  const view = new DataView(bytes.buffer)
  for (let at = 8; at + 8 <= bytes.length; ) {
    const type = tag(at + 4)
    if (type === 'acTL') return true
    if (type === 'IDAT') return false
    at += 12 + view.getUint32(at)
  }
  // Header chunks past 64 KB: unsure, so better keep the file as it is.
  return true
}

export async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file
  try {
    if (file.type !== 'image/jpeg' && (await animated(file))) return file
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    // Past what a canvas can hold (about 16k × 16k in Chromium) the original goes, untouched.
    if (bmp.width * bmp.height > 200_000_000) return (bmp.close(), file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    // A JPEG always goes through (it is the one that carries camera and place); others only when big.
    if (scale === 1 && file.size < SMALL && file.type !== 'image/jpeg') return (bmp.close(), file)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bmp.width * scale))
    canvas.height = Math.max(1, Math.round(bmp.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return (bmp.close(), file)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    // A photo stays a JPEG; PNG and WebP (maybe see-through) become WebP, which keeps the transparency.
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'
    const encode = (q: number) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, q))
    let blob = await encode(QUALITY)
    // Smaller, or a JPEG that only grew a little; a JPEG that grew more gets one try at a lower quality, and
    // that one goes whatever its size (camera and place weigh more than a few bytes). A browser without WebP
    // encoding hands back a PNG: then the original goes.
    const jpeg = type === 'image/jpeg'
    if (blob && jpeg && blob.size >= file.size * 1.2) blob = await encode(0.75)
    if (!blob || blob.type !== type || (!jpeg && blob.size >= file.size)) return file
    const name = type === file.type ? file.name : file.name.replace(/\.[^.]+$/, '') + '.webp'
    return new File([blob], name, { type, lastModified: file.lastModified })
  } catch {
    return file
  }
}

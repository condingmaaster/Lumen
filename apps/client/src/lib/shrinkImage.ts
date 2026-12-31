// "Bilder beim Hochladen verkleinern" (Discord's image compression on upload): a big photo goes up at most
// 2560 px on its longest side, re-encoded, and without its hidden data (camera, place) — less to store on the
// server. Only when that comes out smaller; anything moving (GIF, animated PNG/WebP) or unreadable stays as it is.

const MAX_SIDE = 2560
const QUALITY = 0.85
/** Below this a picture that already fits stays untouched (re-encoding would gain little). */
const SMALL = 1_500_000

/** Animated PNG ("acTL") and animated WebP ("ANIM") would lose their motion: look into the first bytes. */
async function animated(file: File): Promise<boolean> {
  const head = new TextDecoder('latin1').decode(await file.slice(0, 4096).arrayBuffer())
  return file.type === 'image/png' ? head.includes('acTL') : head.includes('ANIM')
}

export async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== 'function') return file
  try {
    if (file.type !== 'image/jpeg' && (await animated(file))) return file
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    // Past what a canvas can hold (about 16k × 16k in Chromium) the original goes, untouched.
    if (bmp.width * bmp.height > 200_000_000) return (bmp.close(), file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.size < SMALL) return (bmp.close(), file)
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
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, QUALITY))
    // A browser without WebP encoding hands back a PNG: then keep the original.
    if (!blob || blob.type !== type || blob.size >= file.size) return file
    const name = type === file.type ? file.name : file.name.replace(/\.[^.]+$/, '') + '.webp'
    return new File([blob], name, { type, lastModified: file.lastModified })
  } catch {
    return file
  }
}

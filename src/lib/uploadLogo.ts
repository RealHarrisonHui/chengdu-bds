'use client'

/**
 * Sponsor logo upload, client side.
 *
 * Shared by the bid dialog and the supporter form, which previously each had their own
 * copy of this fetch-and-parse dance.
 *
 * Two jobs. It shrinks the image before it ever leaves the browser, and it turns a failed
 * upload into a sentence a person can act on.
 */

/**
 * Longest edge we keep, in pixels.
 *
 * The biggest sponsor zone (chest centre) is 0.44 x 0.19 of a 994 x 1435 atlas panel, so
 * ~437 x 273 px of texture. 512 is comfortably above that, and anything larger is detail
 * the shirt cannot show.
 *
 * This matters more than it looks: the logo now travels as a data URL inside the auction
 * state, which every client re-fetches on a poll. An untouched 2 MB PNG would be ~2.7 MB of
 * base64 echoed to everyone every few seconds.
 */
const MAX_EDGE = 512

/** Below this, a small logo is passed through as-is rather than re-encoded. */
const PASS_THROUGH_BYTES = 120 * 1024

function loadBitmap(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file could not be read as an image.'))
    }
    img.src = url
  })
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, quality),
  )
}

/**
 * Downscale to something the shirt can actually render.
 *
 * WebP first — it keeps alpha, which logos need, at a fraction of PNG's size. Browsers
 * that can't encode it return null (or quietly hand back a PNG), so the result's own type
 * is checked rather than assumed, and PNG is the fallback.
 */
async function shrink(file: File): Promise<File> {
  const img = await loadBitmap(file)
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (!w || !h) throw new Error('That image appears to be empty.')

  const scale = Math.min(1, MAX_EDGE / Math.max(w, h))
  // Already small in both dimensions and in bytes: leave it alone rather than re-encoding
  // a crisp logo and softening it for no gain.
  if (scale === 1 && file.size <= PASS_THROUGH_BYTES) return file

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return file
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

  let blob = await toBlob(canvas, 'image/webp', 0.9)
  let ext = 'webp'
  if (!blob || blob.type !== 'image/webp') {
    blob = await toBlob(canvas, 'image/png', 1)
    ext = 'png'
  }
  if (!blob) return file

  // If re-encoding somehow made it bigger, keep the original.
  if (blob.size >= file.size && scale === 1) return file

  return new File([blob], `logo.${ext}`, { type: blob.type })
}

/**
 * Read a response that is supposed to be JSON but might not be.
 *
 * This is the fix for "Failed to execute 'json' on 'Response': Unexpected end of JSON
 * input" — a platform-level failure (a crashed function, a 413 from the edge, a proxy
 * error page) returns HTML or nothing at all, and calling `.json()` on that throws a
 * message about parsing rather than about what went wrong.
 */
async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  if (text) {
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      // Fall through to the status-based message below.
    }
  }
  if (res.status === 413) {
    throw new Error('That image is too large. Try one under 2 MB.')
  }
  throw new Error(
    `Upload failed (${res.status || 'no response'}). Please try a different image.`,
  )
}

/**
 * Raster types the kit compositor can draw.
 *
 * Mirrors `SIGNATURES` in src/app/api/upload/route.ts, including its exclusion of SVG —
 * a preview that accepted a format the server later rejects would be a lie.
 */
const MAGIC: Array<{ mime: string; test: (b: Uint8Array) => boolean }> = [
  {
    mime: 'image/png',
    test: (b) =>
      b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  {
    mime: 'image/jpeg',
    test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'image/webp',
    test: (b) => {
      if (b.length < 12) return false
      const ascii = (from: number, to: number) =>
        String.fromCharCode(...b.slice(from, to))
      return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP'
    },
  },
]

/**
 * Identify a file by its leading bytes rather than its declared MIME type.
 *
 * `File.type` comes from the OS and is empty for some drag sources and forgeable in
 * general, so sniffing is both more permissive (a real PNG with no type still works) and
 * stricter (an `.svg` renamed to `.png` is caught) than trusting it.
 */
async function sniffImageType(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  return MAGIC.find((m) => m.test(head))?.mime ?? null
}

/** Same ceiling the upload route enforces, so preview-only users get the same answer. */
const MAX_FILE_BYTES = 2 * 1024 * 1024

export interface LocalLogo {
  /** Blob URL, valid only for this document. Revoke it when you're done. */
  url: string
  /** The shrunk file, ready to hand to `uploadLogo` if the visitor goes on to bid. */
  file: File
}

/**
 * Prepare a logo for on-device preview. Nothing is uploaded.
 *
 * This is the whole mechanism behind the free try-on: the image is decoded, shrunk and
 * handed back as a blob URL, so it exists only in this tab's memory. There is no request,
 * no row, and no file anywhere — a refresh drops it, which is exactly the promise the UI
 * makes. It also means someone can see their brand on the shirt without giving us an email
 * address, which is the point.
 *
 * Returns the shrunk `File` alongside the URL so that if they do decide to bid, the same
 * bytes go up rather than the original being re-processed.
 */
export async function localLogoPreview(file: File): Promise<LocalLogo> {
  if (file.size === 0) throw new Error('That file is empty.')
  if (file.size > MAX_FILE_BYTES) throw new Error('Logo must be under 2 MB.')

  const sniffed = await sniffImageType(file)
  if (!sniffed) throw new Error('Upload a PNG, JPG or WebP image.')

  const prepared = await shrink(file)
  return { url: URL.createObjectURL(prepared), file: prepared }
}

/**
 * Upload a logo and return the URL to draw on the kit.
 *
 * Throws with a human-readable message on any failure, so callers can put `e.message`
 * straight into their error state.
 */
export async function uploadLogo(file: File): Promise<string> {
  const prepared = await shrink(file)

  const form = new FormData()
  form.append('file', prepared)

  let res: Response
  try {
    res = await fetch('/api/upload', { method: 'POST', body: form })
  } catch {
    throw new Error('Upload failed — check your connection and try again.')
  }

  const json = await readJson(res)
  if (!res.ok || json.ok !== true || typeof json.url !== 'string') {
    const message =
      typeof json.message === 'string' ? json.message : 'Upload failed.'
    throw new Error(message)
  }
  return json.url
}

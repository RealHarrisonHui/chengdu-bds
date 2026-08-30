import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Logo upload.
 *
 * Returns the image as a `data:` URL rather than writing it anywhere.
 *
 * The previous version wrote into `public/uploads`, which works on a laptop and fails on
 * Vercel: the filesystem there is read-only apart from `/tmp`, so `writeFile` threw, the
 * function returned a non-JSON error body, and the browser reported the useless "Failed to
 * execute 'json' on 'Response': Unexpected end of JSON input". Writing to `/tmp` instead
 * would have swapped that for a subtler bug — files vanish between invocations, so logos
 * would 404 minutes later.
 *
 * A data URL has no storage to configure and works identically in both places, which is
 * what makes it right for a preview deployment. It is *not* right forever: the bytes end up
 * inside the auction state, so every polling client re-downloads every logo. The client
 * shrinks images to ≤512px before sending (see `src/lib/uploadLogo.ts`) and `MAX_INLINE`
 * below is the backstop. When this goes properly live, swap this one function for object
 * storage (Supabase Storage / S3 / Vercel Blob) and return the public URL instead — nothing
 * outside this file needs to change, since callers only ever see a URL string.
 *
 * The compositor loads logos with `new Image()` onto a canvas rather than through
 * `next/image`, so a data URL needs no loader configuration to render on the shirt.
 */

/** Hard cap on the raw upload. The client sends far less than this after shrinking. */
const MAX_BYTES = 2 * 1024 * 1024

/**
 * Cap on what may be inlined into auction state, after base64 (~1.37x the raw bytes).
 *
 * Deliberately much lower than MAX_BYTES: this is the number that decides how heavy the
 * shared auction payload gets, not how large a file someone may pick.
 */
const MAX_INLINE = 320 * 1024

/**
 * Type is decided by the file's magic bytes, never the client-supplied MIME type, which is
 * trivially forged. SVG is deliberately unsupported: it can carry script and these render
 * on a public page. Raster only.
 */
const SIGNATURES: Array<{ mime: string; test: (b: Buffer) => boolean }> = [
  {
    mime: 'image/png',
    test: (b) =>
      b.length > 8 &&
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47,
  },
  {
    mime: 'image/jpeg',
    test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'image/webp',
    test: (b) =>
      b.length > 12 &&
      b.toString('ascii', 0, 4) === 'RIFF' &&
      b.toString('ascii', 8, 12) === 'WEBP',
  },
]

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status })
}

export async function POST(req: Request) {
  // One outer catch so this route cannot return a non-JSON body. An unhandled throw here
  // becomes a framework error page, and the client's `res.json()` then fails with a parse
  // error that says nothing about the real cause — which is exactly the bug this fixes.
  try {
    let form: FormData
    try {
      form = await req.formData()
    } catch {
      return fail('Malformed upload.', 400)
    }

    const file = form.get('file')
    if (!(file instanceof File)) return fail('No file supplied.', 400)
    if (file.size === 0) return fail('That file is empty.', 400)
    if (file.size > MAX_BYTES) {
      return fail('Logo must be under 2 MB.', 413)
    }

    const buf = Buffer.from(await file.arrayBuffer())

    const match = SIGNATURES.find((s) => s.test(buf))
    if (!match) return fail('Upload a PNG, JPG or WebP image.', 415)

    const base64 = buf.toString('base64')
    if (base64.length > MAX_INLINE) {
      return fail(
        'That image is too detailed to preview. Try a smaller or simpler logo.',
        413,
      )
    }

    return NextResponse.json({
      ok: true,
      url: `data:${match.mime};base64,${base64}`,
    })
  } catch {
    return fail('Upload failed. Please try a different image.', 500)
  }
}

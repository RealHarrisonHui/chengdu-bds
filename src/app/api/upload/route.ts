import { NextResponse } from 'next/server'
import { clientIp, jsonError } from '@/lib/runtime'
import { LIMITS, rateLimit } from '@/lib/rateLimit'
import { storeLogo } from '@/lib/storage'

export const dynamic = 'force-dynamic'

/**
 * Logo upload.
 *
 * Returns a durable URL. With Supabase configured that is a public object-storage URL;
 * without it (laptop demo) it is still a data URL. Production refuses to run without
 * Supabase, so live polling never re-downloads every logo as base64.
 *
 * Type is decided by the file's magic bytes, never the client-supplied MIME type. SVG is
 * deliberately unsupported: it can carry script and these render on a public page.
 */

const MAX_BYTES = 2 * 1024 * 1024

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

export async function POST(req: Request) {
  try {
    if (!(await rateLimit(`upload:${clientIp(req)}`, LIMITS.upload.max, LIMITS.upload.windowMs))) {
      return jsonError('Too many uploads. Please wait a minute.', 429, { code: 'rate_limited' })
    }

    let form: FormData
    try {
      form = await req.formData()
    } catch {
      return jsonError('Malformed upload.', 400)
    }

    const file = form.get('file')
    if (!(file instanceof File)) return jsonError('No file supplied.', 400)
    if (file.size === 0) return jsonError('That file is empty.', 400)
    if (file.size > MAX_BYTES) {
      return jsonError('Logo must be under 2 MB.', 413)
    }

    const buf = Buffer.from(await file.arrayBuffer())
    const match = SIGNATURES.find((s) => s.test(buf))
    if (!match) return jsonError('Upload a PNG, JPG or WebP image.', 415)

    const url = await storeLogo(buf, match.mime)
    return NextResponse.json({ ok: true, url })
  } catch (err) {
    console.error('[api/upload]', err)
    return jsonError('Upload failed. Please try a different image.', 500)
  }
}

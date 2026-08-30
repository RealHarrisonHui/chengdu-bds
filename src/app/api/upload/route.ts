import { NextResponse } from 'next/server'
import { mkdir, writeFile } from 'fs/promises'
import { randomUUID } from 'crypto'
import path from 'path'

export const dynamic = 'force-dynamic'

const MAX_BYTES = 2 * 1024 * 1024

/**
 * Logo upload.
 *
 * Local disk for now; swap for Supabase Storage alongside the database. The type is
 * checked against the file's magic bytes rather than the client-supplied MIME type,
 * which is trivially forged.
 */
const SIGNATURES: Array<{ ext: string; test: (b: Buffer) => boolean }> = [
  {
    ext: 'png',
    test: (b) =>
      b.length > 8 &&
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47,
  },
  {
    ext: 'jpg',
    test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    ext: 'webp',
    test: (b) =>
      b.length > 12 &&
      b.toString('ascii', 0, 4) === 'RIFF' &&
      b.toString('ascii', 8, 12) === 'WEBP',
  },
]

export async function POST(req: Request) {
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ ok: false, message: 'Malformed upload.' }, { status: 400 })
  }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, message: 'No file supplied.' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { ok: false, message: 'Logo must be under 2 MB.' },
      { status: 413 },
    )
  }

  const buf = Buffer.from(await file.arrayBuffer())

  // SVG is intentionally not accepted: it can carry script, and these render on a
  // public page. Raster only.
  const match = SIGNATURES.find((s) => s.test(buf))
  if (!match) {
    return NextResponse.json(
      { ok: false, message: 'Upload a PNG, JPG or WebP image.' },
      { status: 415 },
    )
  }

  const name = `${randomUUID()}.${match.ext}`
  const dir = path.join(process.cwd(), 'public', 'uploads')
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, name), buf)

  return NextResponse.json({ ok: true, url: `/uploads/${name}` })
}

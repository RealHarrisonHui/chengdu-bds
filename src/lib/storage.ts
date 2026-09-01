/**
 * Logo persistence.
 *
 * Writes to a public Supabase Storage bucket when the database is configured, otherwise
 * returns a data URL so laptop demos still work. Production refuses to boot without
 * Supabase (see runtime.assertPersistentStore), so live logos never sit inside auction JSON.
 */

import { randomUUID } from 'crypto'
import { hasSupabase, sb } from './store/client'

const BUCKET = 'logos'

export async function storeLogo(buf: Buffer, mime: string): Promise<string> {
  if (!hasSupabase) {
    return `data:${mime};base64,${buf.toString('base64')}`
  }

  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'
  const path = `${randomUUID()}.${ext}`
  const { error } = await sb().storage.from(BUCKET).upload(path, buf, {
    contentType: mime,
    upsert: false,
  })
  if (error) {
    throw new Error(`Logo storage failed: ${error.message}`)
  }
  const { data } = sb().storage.from(BUCKET).getPublicUrl(path)
  return data.publicUrl
}

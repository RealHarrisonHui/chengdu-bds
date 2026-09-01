import { cookies } from 'next/headers'
import { createHash, timingSafeEqual } from 'crypto'

/**
 * Admin gate.
 *
 * A single shared password, which is proportionate for one organiser and avoids
 * building a user-accounts system. Set ADMIN_PASSWORD in the environment; if it is
 * unset, admin is locked rather than open, so a missing env var can't expose it.
 */

export const ADMIN_COOKIE = 'jersey_admin'

function expected(): string | null {
  const pw = process.env.ADMIN_PASSWORD
  return pw && pw.length > 0 ? pw : null
}

/** Cookie value is a hash, so the password itself never sits in the browser. */
export function tokenFor(password: string): string {
  const pepper = process.env.ADMIN_SECRET ?? ''
  return createHash('sha256')
    .update(`jersey-admin:${pepper}:${password}`)
    .digest('hex')
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

export function checkPassword(password: string): boolean {
  const pw = expected()
  if (!pw) return false
  return safeEqual(password, pw)
}

export async function isAdmin(): Promise<boolean> {
  const pw = expected()
  if (!pw) return false
  const jar = await cookies()
  const token = jar.get(ADMIN_COOKIE)?.value
  if (!token) return false
  return safeEqual(token, tokenFor(pw))
}

export function adminConfigured(): boolean {
  return expected() !== null
}

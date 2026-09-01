/**
 * Shared request-shape checks.
 *
 * Kept out of the route files so the bid, supporter and payment-intent endpoints reject
 * the same garbage the same way, and so tests can import the rules without spinning up a
 * handler.
 */

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim())
}

/**
 * Optional website on a bid. `javascript:` and protocol-relative junk are refused rather
 * than stored — the CSV and admin surface the value even though the public page does not
 * currently link it.
 */
export function httpUrl(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

/**
 * Artwork we will actually draw.
 *
 * `data:` URLs are the in-memory / test path (see `/api/upload`). Production writes to
 * object storage and must not accept a 300KB payload inline — that is the polling-cost
 * bug this whole swap exists to kill.
 */
export function isAllowedLogoUrl(url: string): boolean {
  if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(url)) {
    return process.env.NODE_ENV !== 'production'
  }
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

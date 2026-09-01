/**
 * Production gates.
 *
 * The in-memory store and the mock payment provider are correct for a laptop demo and
 * fatal on a public URL: bids vanish on the first freeze, and anyone can put a logo on
 * the kit for free. These helpers refuse that combination rather than warning in /admin
 * and hoping someone notices.
 *
 * Stripe and Resend are opted into locally (`PAYMENTS=stripe`, `SEND_EMAILS=yes`) so that
 * a `.env.local` with live keys cannot make `npm test` charge cards or send mail — the
 * same class of accident `scripts/guard.ts` exists to stop for the database.
 */

import { hasSupabase } from './store/client'

export class ProductionMisconfiguredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProductionMisconfiguredError'
  }
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production'
}

/** Persist bids. Required in production; optional on a laptop. */
export function assertPersistentStore(): void {
  if (isProduction() && !hasSupabase) {
    throw new ProductionMisconfiguredError(
      'This auction is not configured for production yet (database missing).',
    )
  }
}

/**
 * Whether to talk to Stripe rather than the mock provider.
 *
 * Production: yes, if the secret key is present (the bid routes still 503 without it).
 * Anywhere else: only with an explicit `PAYMENTS=stripe`, so tests stay hermetic.
 */
export function stripeEnabled(): boolean {
  if (!process.env.STRIPE_SECRET_KEY) return false
  if (isProduction()) return true
  return process.env.PAYMENTS === 'stripe'
}

export function stripePublishableKey(): string | null {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  return key && key.length > 0 ? key : null
}

export function emailEnabled(): boolean {
  if (!process.env.RESEND_API_KEY) return false
  if (isProduction()) return true
  return process.env.SEND_EMAILS === 'yes'
}

export function contactEmail(): string | null {
  const fromEnv = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim()
  if (fromEnv) return fromEnv
  const fromMail = process.env.MAIL_FROM?.trim()
  if (fromMail && fromMail.includes('@')) {
    const match = fromMail.match(/<([^>]+)>/)
    return match ? match[1] : fromMail
  }
  return null
}

export function siteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '')
  if (explicit) return explicit
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL
  if (vercel) return `https://${vercel}`
  return 'http://localhost:3000'
}

export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown'
}

export function jsonError(
  message: string,
  status: number,
  extra?: Record<string, unknown>,
) {
  return Response.json({ ok: false, message, ...extra }, { status })
}

/**
 * Run work after the response when Next provides `after()`, and fire-and-forget when
 * called from a test that invokes the route handler directly (no request context).
 */
export function afterResponse(fn: () => Promise<unknown>): void {
  void import('next/server')
    .then(({ after }) => {
      try {
        after(() => {
          void fn()
        })
      } catch {
        void fn()
      }
    })
    .catch(() => {
      void fn()
    })
}

/**
 * Per-key rate limit.
 *
 * Backed by the live store so two serverless instances share a counter. Fails open if
 * the counter cannot be written: a broken limiter must not take the auction down.
 */

import { consumeRateLimit as consume } from './store'

export async function rateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  try {
    return await consume(key, max, windowMs)
  } catch (err) {
    console.error('[rateLimit] counter failed; allowing request', err)
    return true
  }
}

export const LIMITS = {
  bid: { max: 10, windowMs: 60_000 },
  supporter: { max: 8, windowMs: 60_000 },
  upload: { max: 20, windowMs: 60_000 },
  intent: { max: 15, windowMs: 60_000 },
  login: { max: 8, windowMs: 15 * 60_000 },
} as const

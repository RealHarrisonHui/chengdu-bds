/**
 * Supabase connection for the auction store.
 *
 * Server-only. Every consumer of the store is a route handler or a server component, so
 * the store talks to Postgres with the service role key and never from the browser.
 *
 * Why the service role rather than the anon key: the admin views need to read rows that
 * the RLS policies in supabase/migrations/0001_init.sql deliberately hide from the public
 * (`sponsors.hidden`), and admin mutations need to write. Those policies still matter —
 * they are what protects the anon key path, which is how a browser would subscribe to
 * Realtime — but they are not the gate for this module.
 *
 * `SUPABASE_SERVICE_ROLE_KEY` has no NEXT_PUBLIC_ prefix, which is what keeps it out of
 * the client bundle. Never rename it to one.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''

/**
 * Whether to use Postgres rather than the in-memory store.
 *
 * Requires the service key, not just the anon key: with only the anon key present the
 * store could read but not moderate, which would fail confusingly at the first takedown
 * rather than at startup. Both or neither.
 */
export const hasSupabase = Boolean(url && serviceKey)

// Warn on partial config — one set and one missing — so it doesn't silently fall back and
// look like it worked until someone checks the database. Nothing is logged on neither or
// both (clean states), only the ambiguous middle.
if ((url && !serviceKey) || (!url && serviceKey)) {
  console.warn(
    '[store] Supabase is partially configured. Both NEXT_PUBLIC_SUPABASE_URL and ' +
      'SUPABASE_SERVICE_ROLE_KEY are required; with only one present the store falls back ' +
      'to memory (lost on restart). Current: URL=%s KEY=%s',
    url ? 'set' : 'unset',
    serviceKey ? 'set' : 'unset',
  )
}

let cached: SupabaseClient | null = null

/** The shared service-role client. Throws rather than half-working if misconfigured. */
export function sb(): SupabaseClient {
  if (!hasSupabase) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
    )
  }
  if (!cached) {
    cached = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { 'x-application-name': 'jersey-sponsor-auction' } },
    })
  }
  return cached
}

/**
 * Turn a PostgREST error into something worth reading in a log.
 *
 * Includes `details` and `hint` when present. PostgREST puts the useful part of a
 * constraint or type violation there, and `message` alone can be empty — which turns a
 * precise database complaint into "failed: undefined" at exactly the moment you need it.
 */
export function fail(
  what: string,
  error: { message?: string; code?: string; details?: string | null; hint?: string | null },
): never {
  const parts = [
    error.message || '(no message)',
    error.code ? `code ${error.code}` : '',
    error.details || '',
    error.hint ? `hint: ${error.hint}` : '',
  ].filter(Boolean)
  throw new Error(`Supabase ${what} failed: ${parts.join(' — ')}`)
}

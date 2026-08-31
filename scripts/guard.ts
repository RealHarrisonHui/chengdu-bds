/**
 * Destructive-script guard.
 *
 * `check-supabase.ts` and `check-routes.ts` both call `__resetDb()`, which deletes every
 * row in bids, sponsors, supporters and payment_events. That is fine against a throwaway
 * database and catastrophic against a live one.
 *
 * This exists because the weaker version of the check was not enough. The scripts
 * originally guarded only on `NODE_ENV === 'production'`, and were wired into `npm test`.
 * Next's `loadEnvConfig` reads `.env.local` automatically, so the moment real credentials
 * landed in that file, `npm test` — run casually, from a laptop, with NODE_ENV unset —
 * silently wiped the real project. The lesson is that the dangerous property is *which
 * host you are pointed at*, not which NODE_ENV you happen to have.
 *
 * So: refuse any host that isn't local, unless the caller has explicitly said otherwise
 * for this one invocation.
 */

/** Hosts treated as disposable test databases. */
function isLocalHost(host: string): boolean {
  const name = host.split(':')[0]
  return (
    name === 'localhost' ||
    name === '127.0.0.1' ||
    name === '::1' ||
    name === '0.0.0.0' ||
    name === 'host.docker.internal' ||
    name.endsWith('.local') ||
    // Private ranges, for a database in a container or on the LAN.
    /^10\./.test(name) ||
    /^192\.168\./.test(name) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(name)
  )
}

/**
 * Abort unless the configured database is safe to destroy.
 *
 * Pass when the target is local, or when `ALLOW_DESTRUCTIVE_DB_TESTS=yes` is set for a
 * remote one. The opt-in is deliberately a word rather than `1`, so it cannot be set by
 * accident or inherited from some unrelated CI convention, and it is deliberately not
 * something any npm script sets for you.
 */
export function assertDestructiveTargetAllowed(scriptName: string): void {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  if (!url) return // No Supabase configured; the caller will skip or use memory.

  let host: string
  try {
    host = new URL(url).host
  } catch {
    console.error(`\n${scriptName}: NEXT_PUBLIC_SUPABASE_URL is not a valid URL. Refusing to run.`)
    process.exit(1)
  }

  if (isLocalHost(host)) return

  if (process.env.ALLOW_DESTRUCTIVE_DB_TESTS === 'yes') {
    console.warn(
      `\n⚠  ${scriptName}: running DESTRUCTIVE checks against the REMOTE database at ${host}.\n` +
        '   Every bid, sponsor and supporter row there will be deleted.\n',
    )
    return
  }

  console.error(
    `\n✖ ${scriptName} refuses to run.\n\n` +
      `  Target database: ${host} (not local)\n\n` +
      '  These checks DELETE every row in bids, sponsors, supporters and payment_events,\n' +
      '  and reset settings to defaults. That is only safe on a throwaway database.\n\n' +
      '  If this really is a disposable project and you want to wipe it:\n\n' +
      `      ALLOW_DESTRUCTIVE_DB_TESTS=yes npm run ${scriptName}\n\n` +
      '  To test safely instead, point NEXT_PUBLIC_SUPABASE_URL at a local Postgres, or\n' +
      '  create a separate Supabase project for development.\n',
  )
  process.exit(1)
}

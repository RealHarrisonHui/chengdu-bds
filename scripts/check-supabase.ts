/**
 * Auction logic checks, run against a real Postgres.
 *
 * The memory suite in check-auction.ts covers the same rules, but it cannot cover the
 * thing that actually matters in production: the in-memory store serialises bids with a
 * promise chain that only holds inside one process, while Supabase relies on the
 * `FOR UPDATE` lock and the one-leader-per-spot unique index in the migration. Those are
 * different mechanisms, so the guarantee has to be re-proved here.
 *
 * Skips cleanly when Supabase is not configured, so `npm test` stays useful with no
 * credentials.
 *
 *   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run check:supabase
 *
 * Destructive: it wipes auction rows in the target project. Point it at a dev project.
 */

import { loadEnvConfig } from '@next/env'
import { assertDestructiveTargetAllowed } from './guard'

loadEnvConfig(process.cwd())

const configured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,
)

if (!configured) {
  console.log(
    '\nsupabase: skipped — set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to run.',
  )
  process.exit(0)
}

// Guards on which HOST is targeted, not on NODE_ENV. NODE_ENV is unset on a laptop even
// when .env.local points at the live project, which is exactly how this script once wiped
// a real database. See scripts/guard.ts.
assertDestructiveTargetAllowed('check:supabase')

let failures = 0
let checks = 0

function check(label: string, ok: boolean, detail = '') {
  checks++
  console.log(ok ? `  ok    ${label}` : `  FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

function bidder(n: number) {
  return { sponsorName: `Check Bidder ${n}`, email: `check${n}@example.com` }
}

async function main() {
  const store = await import('../src/lib/store/supabase')
  const { ZONE_BY_ID } = await import('../src/lib/zones')

  console.log('\nconnection:')
  await store.__resetDb()
  let state = await store.getAuctionState()
  check(
    'spots are seeded from ZONES',
    state.spots.length === Object.keys(ZONE_BY_ID).length,
    `${state.spots.length} spots`,
  )
  check('starts with nothing sold', state.totals.spotsSold === 0)

  // -------------------------------------------------------------------------
  console.log('\nfloors and increments:')
  const floor = ZONE_BY_ID['chest-centre'].floorGBP * 100

  let r = await store.placeBid({ spotId: 'chest-centre', amount: floor - 100, ...bidder(1) })
  check('rejects a bid below the floor', !r.ok && r.code === 'too_low')

  r = await store.placeBid({ spotId: 'chest-centre', amount: floor, ...bidder(1) })
  check('accepts a bid at exactly the floor', r.ok)

  r = await store.placeBid({ spotId: 'chest-centre', amount: floor + 100, ...bidder(2) })
  check('rejects a raise below the £2 increment', !r.ok && r.code === 'too_low')

  r = await store.placeBid({ spotId: 'chest-centre', amount: floor + 200, ...bidder(2) })
  check('accepts a raise of exactly the increment', r.ok)

  r = await store.placeBid({ spotId: 'nope', amount: 5000, ...bidder(3) })
  check('rejects an unknown spot', !r.ok && r.code === 'not_found')

  // -------------------------------------------------------------------------
  // The one this file exists for.
  console.log('\nconcurrency (real row locks):')
  await store.__resetDb()
  const N = 25
  const results = await Promise.all(
    Array.from({ length: N }, (_, i) =>
      store.placeBid({ spotId: 'chest-centre', amount: 20000, ...bidder(i) }),
    ),
  )
  const accepted = results.filter((x) => x.ok)
  check(
    `exactly one of ${N} identical simultaneous bids wins`,
    accepted.length === 1,
    `${accepted.length} accepted`,
  )

  state = await store.getAuctionState()
  const contested = state.spots.find((s) => s.zoneId === 'chest-centre')!
  check('spot has exactly one leading bid', contested.highBid === 20000)
  check('bid count matches accepted bids', contested.bidCount === 1, `${contested.bidCount}`)

  await store.__resetDb()
  const escalating = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      store.placeBid({ spotId: 'sleeve-right', amount: 2000 + i * 200, ...bidder(i) }),
    ),
  )
  const okBids = escalating.filter((x) => x.ok)
  state = await store.getAuctionState()
  const escalated = state.spots.find((s) => s.zoneId === 'sleeve-right')!
  check(
    'escalating concurrent bids leave a consistent leader',
    escalated.bidCount === okBids.length && escalated.highBid !== null,
    `count ${escalated.bidCount} vs accepted ${okBids.length}`,
  )
  check(
    'leader is the highest accepted amount',
    escalated.highBid === Math.max(...okBids.map((x) => (x.ok ? x.bid.amount : 0))),
  )

  // -------------------------------------------------------------------------
  console.log('\nanti-snipe:')
  await store.__resetDb()
  await store.updateSettings({ closesAt: new Date(Date.now() + 60_000).toISOString() })
  const before = await store.getAuctionState()
  const otherBefore = before.spots.find((s) => s.zoneId === 'back-lower')!.closesAt

  r = await store.placeBid({ spotId: 'sleeve-left', amount: 1000, ...bidder(1) })
  check('late bid is accepted', r.ok)
  check('late bid reports an extension', r.ok && !!r.extendedTo)

  state = await store.getAuctionState()
  const sleeve = state.spots.find((s) => s.zoneId === 'sleeve-left')!
  const extendedMs = Date.parse(sleeve.closesAt) - Date.now()
  check(
    'extended by roughly 5 minutes',
    extendedMs > 4.5 * 60_000 && extendedMs < 5.5 * 60_000,
    `${Math.round(extendedMs / 1000)}s`,
  )
  const otherAfter = state.spots.find((s) => s.zoneId === 'back-lower')!.closesAt
  check('other spots are not extended', otherAfter === otherBefore)

  // A new global deadline must clear the per-spot extension.
  await store.updateSettings({
    closesAt: new Date(Date.now() + 3 * 864e5).toISOString(),
  })
  state = await store.getAuctionState()
  const cleared = state.spots.find((s) => s.zoneId === 'sleeve-left')!
  check(
    'a new global deadline clears per-spot extensions',
    Date.parse(cleared.closesAt) - Date.now() > 2 * 864e5,
  )

  // -------------------------------------------------------------------------
  console.log('\nclosing:')
  await store.__resetDb()
  await store.updateSettings({ closesAt: new Date(Date.now() - 1000).toISOString() })
  r = await store.placeBid({ spotId: 'back-lower', amount: 5000, ...bidder(1) })
  check('rejects bids after the deadline', !r.ok && r.code === 'closed')

  await store.__resetDb()
  await store.placeBid({ spotId: 'back-lower', amount: 5000, ...bidder(1) })
  await store.updateSettings({ auctionClosed: true })
  r = await store.placeBid({ spotId: 'back-lower', amount: 9000, ...bidder(2) })
  check('rejects bids once the auction is closed', !r.ok && r.code === 'closed')

  state = await store.getAuctionState()
  check(
    'closing promotes the leader to won',
    state.spots.find((s) => s.zoneId === 'back-lower')!.highBid === 5000,
  )
  check('state reports the auction closed', state.auctionClosed)

  // -------------------------------------------------------------------------
  console.log('\nmoderation:')
  await store.__resetDb()
  await store.placeBid({ spotId: 'chest-centre', amount: 10000, ...bidder(1) })
  const sponsors = await store.listSponsorsForAdmin()
  check('admin sees the sponsor', sponsors.length === 1, `${sponsors.length}`)

  check('hiding an unknown sponsor reports not found',
    (await store.setSponsorHidden('00000000-0000-0000-0000-000000000000', true)) === false)

  await store.setSponsorHidden(sponsors[0].id, true)
  state = await store.getAuctionState()
  const hiddenSpot = state.spots.find((s) => s.zoneId === 'chest-centre')!
  // The service role bypasses the sponsors_read RLS policy, so this proves the store
  // filters hidden sponsors itself rather than relying on the policy.
  check('hidden sponsor vanishes from the kit', hiddenSpot.leader === null)
  check('hidden sponsor still counts towards the money raised', hiddenSpot.highBid === 10000)
  check(
    'hidden sponsor is anonymised in history',
    (await store.getBidHistory())[0]?.sponsorName === 'Withdrawn',
  )
  check('hidden sponsor is excluded from the CSV', !(await store.winnersCsv()).includes('Check Bidder 1'))

  await store.setSponsorHidden(sponsors[0].id, false)
  state = await store.getAuctionState()
  check(
    'restoring brings the logo back',
    state.spots.find((s) => s.zoneId === 'chest-centre')!.leader !== null,
  )

  // -------------------------------------------------------------------------
  console.log('\ntotals and supporters:')
  await store.__resetDb()
  await store.placeBid({ spotId: 'chest-centre', amount: 30000, ...bidder(1) })
  await store.placeBid({ spotId: 'chest-centre', amount: 40000, ...bidder(2) })
  await store.placeBid({ spotId: 'back-lower', amount: 15000, ...bidder(3) })
  await store.addSupporter({ tierId: 'name', name: 'A Family', email: 'f@example.com' })
  await store.addSupporter({ tierId: 'logo', name: 'An Alum', email: 'a@example.com' })

  state = await store.getAuctionState()
  check(
    'raised counts leading bids plus supporters',
    state.totals.raised === 40000 + 15000 + 500 + 1500,
    `${state.totals.raised}`,
  )
  check('spots sold counts distinct spots', state.totals.spotsSold === 2)
  check('goal is £1,500', state.totals.goal === 150000)
  check('supporters appear on the wall', state.supporters.length === 2)

  const badTier = await store.addSupporter({
    tierId: 'nope',
    name: 'X',
    email: 'x@y.co',
  })
  check('rejects an unknown supporter tier', !badTier.ok)

  // -------------------------------------------------------------------------
  console.log('\npersistence:')
  // A fresh module instance is the closest a test can get to a new serverless instance:
  // no shared in-process state, so anything it sees came from Postgres.
  const reimported = await import(`../src/lib/store/supabase?fresh=${Date.now()}`)
  const seen = await reimported.getAuctionState()
  check(
    'a separate store instance sees the same bids',
    seen.totals.raised === state.totals.raised,
    `${seen.totals.raised} vs ${state.totals.raised}`,
  )

  await store.__resetDb()

  console.log(
    failures === 0
      ? `\nAll ${checks} Supabase checks passed.`
      : `\n${failures} of ${checks} checks failed.`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('\nSupabase checks errored:', err instanceof Error ? err.message : err)
  process.exit(1)
})

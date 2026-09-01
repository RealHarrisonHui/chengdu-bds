/**
 * Auction logic checks.
 *
 * The concurrency test is the one that matters: two people bidding on the same spot in
 * the same instant is the case that breaks naive read-then-write, and it's the failure
 * that would actually cost the club money or credibility.
 */

import {
  __resetDb,
  getAuctionState,
  placeBid,
  updateSettings,
  addSupporter,
  setSponsorHidden,
  listSponsorsForAdmin,
  winnersCsv,
  getBidHistory,
} from '../src/lib/store/memory'
import { ZONE_BY_ID } from '../src/lib/zones'

let failures = 0
let checks = 0

function check(label: string, ok: boolean, detail = '') {
  checks++
  if (ok) {
    console.log(`  ok    ${label}`)
  } else {
    failures++
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

function bidder(n: number) {
  return {
    sponsorName: `Bidder ${n}`,
    email: `bidder${n}@example.com`,
  }
}

async function main() {
  // -------------------------------------------------------------------------
  console.log('\nfloors and increments:')
  __resetDb()
  const floor = ZONE_BY_ID['chest-centre'].floorGBP * 100

  let r = await placeBid({
    spotId: 'chest-centre',
    amount: floor - 100,
    ...bidder(1),
  })
  check('rejects a bid below the floor', !r.ok && r.code === 'too_low')

  r = await placeBid({ spotId: 'chest-centre', amount: floor, ...bidder(1) })
  check('accepts a bid at exactly the floor', r.ok)

  r = await placeBid({ spotId: 'chest-centre', amount: floor + 100, ...bidder(2) })
  check(
    'rejects a raise below the £2 increment',
    !r.ok && r.code === 'too_low',
    'ok' in r && r.ok ? 'was accepted' : '',
  )

  r = await placeBid({ spotId: 'chest-centre', amount: floor + 200, ...bidder(2) })
  check('accepts a raise of exactly the increment', r.ok)

  r = await placeBid({ spotId: 'nope', amount: 5000, ...bidder(3) })
  check('rejects an unknown spot', !r.ok && r.code === 'not_found')

  r = await placeBid({ spotId: 'chest-centre', amount: -500, ...bidder(3) })
  check('rejects a negative amount', !r.ok)

  r = await placeBid({ spotId: 'chest-centre', amount: 99999, sponsorName: '', email: 'x@y.co' })
  check('rejects a blank display name', !r.ok && r.code === 'invalid')

  r = await placeBid({ spotId: 'chest-centre', amount: 99999, sponsorName: 'X', email: '' })
  check('rejects a blank email', !r.ok && r.code === 'invalid')

  __resetDb()
  r = await placeBid({
    spotId: 'nape',
    amount: 800,
    holdId: 'pi_same',
    ...bidder(1),
  })
  const firstId = r.ok ? r.bid.id : ''
  r = await placeBid({
    spotId: 'nape',
    amount: 800,
    holdId: 'pi_same',
    ...bidder(1),
  })
  check(
    'replaying the same charge id does not double-bid',
    r.ok && r.bid.id === firstId,
  )

  // -------------------------------------------------------------------------
  console.log('\nleader bookkeeping:')
  __resetDb()
  await placeBid({ spotId: 'back-lower', amount: 5000, ...bidder(1) })
  await placeBid({ spotId: 'back-lower', amount: 7000, ...bidder(2) })
  await placeBid({ spotId: 'back-lower', amount: 9000, ...bidder(3) })

  let state = getAuctionState()
  const backLower = state.spots.find((s) => s.zoneId === 'back-lower')!
  check('high bid is the latest winner', backLower.highBid === 9000, `${backLower.highBid}`)
  check('leader is the latest bidder', backLower.leader?.name === 'Bidder 3')
  check('bid count includes outbid bids', backLower.bidCount === 3, `${backLower.bidCount}`)
  check('minNextBid is high + increment', backLower.minNextBid === 9200)

  const history = getBidHistory('back-lower')
  check('history is newest first', history[0]?.amount === 9000)

  // -------------------------------------------------------------------------
  // The important one.
  console.log('\nconcurrency:')
  __resetDb()
  const N = 25
  const results = await Promise.all(
    Array.from({ length: N }, (_, i) =>
      placeBid({ spotId: 'chest-centre', amount: 20000, ...bidder(i) }),
    ),
  )
  const accepted = results.filter((x) => x.ok)
  check(
    `exactly one of ${N} identical simultaneous bids wins`,
    accepted.length === 1,
    `${accepted.length} accepted`,
  )
  check(
    'the rest are rejected as too low',
    results.filter((x) => !x.ok && x.code === 'too_low').length === N - 1,
  )

  state = getAuctionState()
  const contested = state.spots.find((s) => s.zoneId === 'chest-centre')!
  check('spot has exactly one leading bid', contested.highBid === 20000)
  check('bid count matches accepted bids', contested.bidCount === 1)

  // Escalating concurrent bids: the highest must end up leading, and no bid may be
  // silently lost.
  __resetDb()
  const escalating = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      placeBid({ spotId: 'sleeve-right', amount: 2000 + i * 200, ...bidder(i) }),
    ),
  )
  const okCount = escalating.filter((x) => x.ok).length
  state = getAuctionState()
  const escalated = state.spots.find((s) => s.zoneId === 'sleeve-right')!
  check(
    'escalating concurrent bids leave a consistent leader',
    escalated.bidCount === okCount && escalated.highBid !== null,
    `count ${escalated.bidCount} vs accepted ${okCount}`,
  )
  check(
    'leader is the highest accepted amount',
    escalated.highBid ===
      Math.max(...escalating.filter((x) => x.ok).map((x) => (x.ok ? x.bid.amount : 0))),
  )

  // -------------------------------------------------------------------------
  console.log('\nanti-snipe:')
  __resetDb()
  // Deadline 60s out — inside the 5 minute window.
  updateSettings({ closesAt: new Date(Date.now() + 60_000).toISOString() })
  const before = getAuctionState()
  const otherBefore = before.spots.find((s) => s.zoneId === 'back-lower')!.closesAt

  r = await placeBid({ spotId: 'sleeve-left', amount: 1000, ...bidder(1) })
  check('late bid is accepted', r.ok)
  check('late bid reports an extension', r.ok && !!r.extendedTo)

  state = getAuctionState()
  const sleeve = state.spots.find((s) => s.zoneId === 'sleeve-left')!
  const extendedMs = Date.parse(sleeve.closesAt) - Date.now()
  check(
    'extended by roughly 5 minutes',
    extendedMs > 4.5 * 60_000 && extendedMs < 5.5 * 60_000,
    `${Math.round(extendedMs / 1000)}s`,
  )

  const otherAfter = state.spots.find((s) => s.zoneId === 'back-lower')!.closesAt
  check('other spots are not extended', otherAfter === otherBefore)

  // A bid well before the deadline must not extend anything.
  __resetDb()
  updateSettings({ closesAt: new Date(Date.now() + 3 * 864e5).toISOString() })
  r = await placeBid({ spotId: 'back-lower', amount: 5000, ...bidder(1) })
  check('early bid does not extend', r.ok && !r.extendedTo)

  // -------------------------------------------------------------------------
  console.log('\nclosing:')
  __resetDb()
  updateSettings({ closesAt: new Date(Date.now() - 1000).toISOString() })
  r = await placeBid({ spotId: 'back-lower', amount: 5000, ...bidder(1) })
  check('rejects bids after the deadline', !r.ok && r.code === 'closed')

  __resetDb()
  await placeBid({ spotId: 'back-lower', amount: 5000, ...bidder(1) })
  updateSettings({ auctionClosed: true })
  r = await placeBid({ spotId: 'back-lower', amount: 9000, ...bidder(2) })
  check('rejects bids once the auction is closed', !r.ok && r.code === 'closed')
  state = getAuctionState()
  check(
    'closing promotes the leader to won',
    state.spots.find((s) => s.zoneId === 'back-lower')!.highBid === 5000,
  )
  check('state reports the auction closed', state.auctionClosed)

  // -------------------------------------------------------------------------
  console.log('\nmoderation:')
  __resetDb()
  await placeBid({ spotId: 'chest-centre', amount: 10000, ...bidder(1) })
  const sponsors = listSponsorsForAdmin()
  check('admin sees the sponsor', sponsors.length === 1)

  setSponsorHidden(sponsors[0].id, true)
  state = getAuctionState()
  const hiddenSpot = state.spots.find((s) => s.zoneId === 'chest-centre')!
  check('hidden sponsor vanishes from the kit', hiddenSpot.leader === null)
  check(
    'hidden sponsor still counts towards the money raised',
    hiddenSpot.highBid === 10000,
  )
  check('hidden sponsor is anonymised in history', getBidHistory()[0].sponsorName === 'Withdrawn')
  check('hidden sponsor is excluded from the CSV', !winnersCsv().includes('Bidder 1'))

  setSponsorHidden(sponsors[0].id, false)
  check(
    'restoring brings the logo back',
    getAuctionState().spots.find((s) => s.zoneId === 'chest-centre')!.leader !== null,
  )

  // -------------------------------------------------------------------------
  console.log('\ntotals and supporters:')
  __resetDb()
  await placeBid({ spotId: 'chest-centre', amount: 30000, ...bidder(1) })
  await placeBid({ spotId: 'chest-centre', amount: 40000, ...bidder(2) })
  await placeBid({ spotId: 'back-lower', amount: 15000, ...bidder(3) })
  addSupporter({ tierId: 'name', name: 'A Family', email: 'f@example.com' })
  addSupporter({ tierId: 'logo', name: 'An Alum', email: 'a@example.com' })

  state = getAuctionState()
  // Only leading bids count, not the whole bid history — otherwise an outbid war
  // would inflate the thermometer past what the club will actually collect.
  check(
    'raised counts leading bids plus supporters',
    state.totals.raised === 40000 + 15000 + 500 + 1500,
    `${state.totals.raised}`,
  )
  check('spots sold counts distinct spots', state.totals.spotsSold === 2)
  check('goal is £1,500', state.totals.goal === 150000)
  check(
    'percent is derived from raised over goal',
    state.totals.percent === Math.round((state.totals.raised / 150000) * 100),
  )

  const supporterState = getAuctionState()
  check('supporters appear on the wall', supporterState.supporters.length === 2)

  // -------------------------------------------------------------------------
  console.log('\ndeadline handling:')
  __resetDb()
  state = getAuctionState()
  check(
    'headline deadline is the earliest open spot',
    state.spots.every((s) => Date.parse(s.closesAt) >= Date.parse(state.closesAt)),
  )

  console.log(
    failures === 0
      ? `\nAll ${checks} auction checks passed.`
      : `\n${failures} of ${checks} checks failed.`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main()

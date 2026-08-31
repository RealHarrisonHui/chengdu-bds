/**
 * In-memory auction store.
 *
 * Mirrors supabase/migrations/0001_init.sql so the site runs with no credentials and
 * the same behavioural tests cover both backends. Data resets on server restart,
 * which is what you want for demoing to the team.
 *
 * Bids are serialised through a promise chain rather than a real row lock — same
 * guarantee (one winner per spot under concurrent bids), different mechanism.
 */

import { randomUUID } from 'crypto'
import { CAMPAIGN, depositForPence } from '../config'
import {
  MIN_INCREMENT_GBP,
  SUPPORTER_BY_ID,
  TIER_SIZE_CM,
  ZONES,
} from '../zones'
import type {
  AuctionState,
  Bid,
  BidResult,
  Pence,
  Sponsor,
  SpotState,
  Supporter,
} from '../types'

interface SpotRow {
  zoneId: string
  floor: Pence
  sellable: boolean
  closesAt: string | null
}

interface Db {
  spots: Map<string, SpotRow>
  bids: Bid[]
  sponsors: Map<string, Sponsor>
  supporters: Supporter[]
  settings: {
    goal: Pence
    closesAt: string
    antiSnipeMinutes: number
    auctionClosed: boolean
  }
}

// Survives Next.js dev hot-reloads, which otherwise wipe module state on every edit.
const globalForDb = globalThis as unknown as { __auctionDb?: Db }

function freshDb(): Db {
  return {
    spots: new Map(
      ZONES.map((z) => [
        z.id,
        {
          zoneId: z.id,
          floor: z.floorGBP * 100,
          sellable: z.sellable,
          closesAt: null,
        },
      ]),
    ),
    bids: [],
    sponsors: new Map(),
    supporters: [],
    settings: {
      goal: CAMPAIGN.goalGBP * 100,
      closesAt: CAMPAIGN.defaultClosesAt,
      antiSnipeMinutes: CAMPAIGN.antiSnipeMinutes,
      auctionClosed: false,
    },
  }
}

function db(): Db {
  if (!globalForDb.__auctionDb) globalForDb.__auctionDb = freshDb()
  return globalForDb.__auctionDb
}

/** Test-only reset. */
export function __resetDb() {
  globalForDb.__auctionDb = freshDb()
}

const INCREMENT: Pence = MIN_INCREMENT_GBP * 100

function spotClosesAt(row: SpotRow): string {
  return row.closesAt ?? db().settings.closesAt
}

function leadingBid(spotId: string): Bid | undefined {
  return db().bids.find(
    (b) => b.spotId === spotId && (b.status === 'leading' || b.status === 'won'),
  )
}

function minNextBid(row: SpotRow): Pence {
  const high = leadingBid(row.zoneId)
  return high ? high.amount + INCREMENT : row.floor
}

// ---------------------------------------------------------------------------
// Bidding — serialised so concurrent calls cannot interleave read and write.
// ---------------------------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve()

/** Run fn with exclusive access to the store. */
function serialise<T>(fn: () => T): Promise<T> {
  const run = chain.then(fn, fn)
  // Keep the chain alive regardless of individual outcomes.
  chain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

export interface PlaceBidInput {
  spotId: string
  amount: Pence
  sponsorName: string
  sponsorUrl?: string | null
  logoUrl?: string | null
  email: string
  /**
   * Print the sponsor's name under their logo. Defaults to true.
   *
   * False when their artwork already includes the name — see Sponsor.printName. Ignored
   * when there is no logo, since the name is then all there is to draw.
   */
  printName?: boolean
}

export function placeBid(input: PlaceBidInput): Promise<BidResult> {
  return serialise(() => {
    const d = db()
    const row = d.spots.get(input.spotId)

    if (!row) {
      return {
        ok: false as const,
        code: 'not_found' as const,
        message: 'That spot does not exist.',
      }
    }
    if (!row.sellable) {
      return {
        ok: false as const,
        code: 'not_sellable' as const,
        message: 'That spot is not for sale.',
      }
    }
    if (d.settings.auctionClosed) {
      return {
        ok: false as const,
        code: 'closed' as const,
        message: 'The auction has closed.',
      }
    }

    const closesAt = spotClosesAt(row)
    const now = Date.now()
    if (now >= Date.parse(closesAt)) {
      return {
        ok: false as const,
        code: 'closed' as const,
        message: 'Bidding on this spot has closed.',
      }
    }

    if (
      !Number.isFinite(input.amount) ||
      !Number.isInteger(input.amount) ||
      input.amount <= 0
    ) {
      return {
        ok: false as const,
        code: 'invalid' as const,
        message: 'Enter a bid amount.',
      }
    }
    if (!input.sponsorName?.trim()) {
      return {
        ok: false as const,
        code: 'invalid' as const,
        message: 'Enter the name to display.',
      }
    }
    if (!input.email?.trim()) {
      return {
        ok: false as const,
        code: 'invalid' as const,
        message: 'Enter an email so we can reach you.',
      }
    }

    const required = minNextBid(row)
    if (input.amount < required) {
      return {
        ok: false as const,
        code: 'too_low' as const,
        message:
          leadingBid(row.zoneId) === undefined
            ? 'That is below the opening price for this spot.'
            : 'Someone has already bid at or above that.',
        minNextBid: required,
      }
    }

    const sponsor: Sponsor = {
      id: randomUUID(),
      name: input.sponsorName.trim().slice(0, 80),
      url: input.sponsorUrl?.trim() || null,
      logoUrl: input.logoUrl?.trim() || null,
      printName: input.printName !== false,
      hidden: false,
      createdAt: new Date(now).toISOString(),
    }
    d.sponsors.set(sponsor.id, sponsor)

    for (const b of d.bids) {
      if (b.spotId === input.spotId && b.status === 'leading') b.status = 'outbid'
    }

    const bid: Bid = {
      id: randomUUID(),
      spotId: input.spotId,
      sponsorId: sponsor.id,
      amount: input.amount,
      depositAmount: depositForPence(input.amount),
      holdId: null,
      status: 'leading',
      createdAt: new Date(now).toISOString(),
    }
    d.bids.unshift(bid)

    // Anti-snipe: extend this spot only.
    let extendedTo: string | undefined
    const windowMs = d.settings.antiSnipeMinutes * 60_000
    if (Date.parse(closesAt) - now < windowMs) {
      extendedTo = new Date(now + windowMs).toISOString()
      row.closesAt = extendedTo
    }

    return { ok: true as const, bid, extendedTo }
  })
}

export function attachHold(bidId: string, holdId: string) {
  const bid = db().bids.find((b) => b.id === bidId)
  if (bid) bid.holdId = holdId
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function getAuctionState(): AuctionState {
  const d = db()
  const now = Date.now()

  const spots: SpotState[] = ZONES.map((zone) => {
    const row = d.spots.get(zone.id)!
    const lead = leadingBid(zone.id)
    const sponsor = lead ? d.sponsors.get(lead.sponsorId) : undefined
    const visible = sponsor && !sponsor.hidden ? sponsor : undefined
    const closesAt = spotClosesAt(row)

    return {
      zoneId: zone.id,
      label: zone.label,
      blurb: zone.blurb,
      tier: zone.tier,
      sizeLabel: TIER_SIZE_CM[zone.tier],
      floor: row.floor,
      sellable: row.sellable,
      reservedNote: zone.reservedNote,
      minNextBid: minNextBid(row),
      highBid: lead?.amount ?? null,
      bidCount: d.bids.filter((b) => b.spotId === zone.id && b.status !== 'void')
        .length,
      closesAt,
      closed: d.settings.auctionClosed || now >= Date.parse(closesAt),
      leader: visible
        ? {
            sponsorId: visible.id,
            name: visible.name,
            url: visible.url,
            logoUrl: visible.logoUrl,
            printName: visible.printName,
          }
        : null,
    }
  })

  const supporters = d.supporters.filter((s) => !s.hidden)

  // Raised counts leading bids (what we'd collect if it closed now) plus supporters.
  const fromSpots = spots.reduce((sum, s) => sum + (s.highBid ?? 0), 0)
  const fromSupporters = supporters.reduce((sum, s) => sum + s.amount, 0)
  const raised = fromSpots + fromSupporters

  const openDeadlines = spots
    .filter((s) => !s.closed)
    .map((s) => Date.parse(s.closesAt))
  const closesAt = openDeadlines.length
    ? new Date(Math.min(...openDeadlines)).toISOString()
    : d.settings.closesAt

  return {
    spots,
    supporters,
    totals: {
      raised,
      goal: d.settings.goal,
      percent: d.settings.goal ? Math.round((raised / d.settings.goal) * 100) : 0,
      spotsSold: spots.filter((s) => s.highBid !== null).length,
      spotsTotal: spots.filter((s) => s.sellable).length,
      bidCount: d.bids.filter((b) => b.status !== 'void').length,
    },
    closesAt,
    auctionClosed: d.settings.auctionClosed || openDeadlines.length === 0,
  }
}

export interface BidHistoryEntry {
  id: string
  spotId: string
  spotLabel: string
  amount: Pence
  sponsorName: string
  status: Bid['status']
  createdAt: string
}

export function getBidHistory(spotId?: string, limit = 50): BidHistoryEntry[] {
  const d = db()
  return d.bids
    .filter((b) => (spotId ? b.spotId === spotId : true) && b.status !== 'void')
    .slice(0, limit)
    .map((b) => {
      const sponsor = d.sponsors.get(b.sponsorId)
      const zone = ZONES.find((z) => z.id === b.spotId)
      return {
        id: b.id,
        spotId: b.spotId,
        spotLabel: zone?.label ?? b.spotId,
        amount: b.amount,
        // Hidden sponsors are anonymised in history rather than removed, so the bid
        // count and the price trail stay honest.
        sponsorName:
          sponsor && !sponsor.hidden ? sponsor.name : 'Withdrawn',
        status: b.status,
        createdAt: b.createdAt,
      }
    })
}

// ---------------------------------------------------------------------------
// Supporters
// ---------------------------------------------------------------------------

export function addSupporter(input: {
  tierId: string
  name: string
  logoUrl?: string | null
  email: string
}): { ok: true; supporter: Supporter } | { ok: false; message: string } {
  const tier = SUPPORTER_BY_ID[input.tierId]
  if (!tier) return { ok: false, message: 'Unknown supporter tier.' }
  if (!input.name?.trim()) return { ok: false, message: 'Enter a name.' }
  if (!input.email?.trim()) return { ok: false, message: 'Enter an email.' }

  const supporter: Supporter = {
    id: randomUUID(),
    tierId: tier.id,
    name: input.name.trim().slice(0, 80),
    logoUrl: tier.kind === 'logo' ? input.logoUrl?.trim() || null : null,
    amount: tier.priceGBP * 100,
    hidden: false,
    createdAt: new Date().toISOString(),
  }
  db().supporters.unshift(supporter)
  return { ok: true, supporter }
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export function listSponsorsForAdmin() {
  const d = db()
  return [...d.sponsors.values()]
    .map((s) => {
      const bid = d.bids.find((b) => b.sponsorId === s.id)
      const zone = bid ? ZONES.find((z) => z.id === bid.spotId) : undefined
      return {
        ...s,
        spotId: bid?.spotId ?? null,
        spotLabel: zone?.label ?? null,
        amount: bid?.amount ?? 0,
        leading: bid?.status === 'leading' || bid?.status === 'won',
      }
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

export function setSponsorHidden(id: string, hidden: boolean): boolean {
  const sponsor = db().sponsors.get(id)
  if (!sponsor) return false
  sponsor.hidden = hidden
  return true
}

export function setSupporterHidden(id: string, hidden: boolean): boolean {
  const s = db().supporters.find((x) => x.id === id)
  if (!s) return false
  s.hidden = hidden
  return true
}

export function updateSettings(patch: {
  closesAt?: string
  goal?: Pence
  auctionClosed?: boolean
}) {
  const d = db()
  if (patch.closesAt) {
    d.settings.closesAt = patch.closesAt
    // Clear per-spot extensions so a new global deadline actually applies.
    for (const row of d.spots.values()) row.closesAt = null
  }
  if (typeof patch.goal === 'number') d.settings.goal = patch.goal
  if (typeof patch.auctionClosed === 'boolean') {
    d.settings.auctionClosed = patch.auctionClosed
    if (patch.auctionClosed) {
      for (const b of d.bids) if (b.status === 'leading') b.status = 'won'
    }
  }
  return d.settings
}

export function getSettings() {
  return { ...db().settings }
}

/** Winners as CSV, for handing to Kelme. */
export function winnersCsv(): string {
  const d = db()
  const rows = [
    [
      'spot',
      'tier',
      'sponsor',
      'url',
      'logo_url',
      // The print shop needs this: it decides whether the name is set beneath the artwork.
      'print_name_under_logo',
      'amount_gbp',
      'status',
    ],
  ]
  for (const zone of ZONES) {
    const bid = leadingBid(zone.id)
    if (!bid) continue
    const sponsor = d.sponsors.get(bid.sponsorId)
    if (!sponsor || sponsor.hidden) continue
    rows.push([
      zone.label,
      zone.tier,
      sponsor.name,
      sponsor.url ?? '',
      sponsor.logoUrl ?? '',
      // No logo means the name is the print, so it is always set.
      sponsor.logoUrl && !sponsor.printName ? 'no' : 'yes',
      (bid.amount / 100).toFixed(2),
      bid.status,
    ])
  }
  return rows
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\n')
}

/** Seed plausible bids for demoing. Idempotent-ish: clears first. */
export function seedDemoData() {
  __resetDb()
  const d = db()
  d.settings.closesAt = new Date(Date.now() + 4 * 864e5).toISOString()

  const demo: Array<[string, string, number]> = [
    ['chest-centre', 'Chengdu Hotpot House', 24000],
    ['chest-centre', 'Jinli Coffee Co.', 31000],
    ['back-lower', 'Sichuan Noodle Bar', 18500],
    ['sleeve-left', 'Bubble Tea Lab', 2600],
    ['flank-left', 'Panda Print Shop', 1400],
    ['nape', 'Anon Alum', 900],
  ]
  for (const [spotId, name, amount] of demo) {
    const row = d.spots.get(spotId)
    if (!row) continue
    const sponsor: Sponsor = {
      id: randomUUID(),
      name,
      url: null,
      logoUrl: null,
      printName: true,
      hidden: false,
      createdAt: new Date().toISOString(),
    }
    d.sponsors.set(sponsor.id, sponsor)
    for (const b of d.bids) {
      if (b.spotId === spotId && b.status === 'leading') b.status = 'outbid'
    }
    d.bids.unshift({
      id: randomUUID(),
      spotId,
      sponsorId: sponsor.id,
      amount,
      depositAmount: depositForPence(amount),
      holdId: null,
      status: 'leading',
      createdAt: new Date().toISOString(),
    })
  }

  addSupporter({ tierId: 'name', name: "Wei's family", email: 'a@example.com' })
  addSupporter({ tierId: 'logo', name: 'BDS Alumni 2019', email: 'b@example.com' })
  addSupporter({ tierId: 'name', name: 'Harrison', email: 'c@example.com' })
}

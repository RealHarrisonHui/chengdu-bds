/**
 * Postgres-backed auction store.
 *
 * Mirrors src/lib/store/memory.ts exactly in behaviour; the difference is where the
 * concurrency guarantee comes from. In memory it is a promise chain that only holds
 * within one process — worthless on serverless, where two bidders may be served by two
 * instances. Here it is the `FOR UPDATE` row lock inside `place_bid()` plus the
 * `bids_one_leader_per_spot` unique index, both in supabase/migrations/0001_init.sql.
 * That is the whole reason this file exists.
 *
 * Money stays integer pence end to end. Postgres `bigint` arrives from PostgREST as a
 * JS number; every amount here is well under 2^53 pence, so that is safe.
 */

import { CAMPAIGN, depositForPence } from '../config'
import { MIN_INCREMENT_GBP, SUPPORTER_BY_ID, TIER_SIZE_CM, ZONES } from '../zones'
import type {
  AuctionState,
  Bid,
  BidResult,
  Pence,
  PaymentEventKind,
  PendingPayment,
  PendingPayload,
  PendingStatus,
  Sponsor,
  SpotState,
  Supporter,
  WonBid,
} from '../types'
import { fail, sb } from './client'
import type {
  BidHistoryEntry,
  PaymentEventRow,
  PlaceBidInput,
  SettingsResult,
} from './memory'

// ---------------------------------------------------------------------------
// Row shapes, as PostgREST returns them.
// ---------------------------------------------------------------------------

interface SpotRow {
  zone_id: string
  floor_pence: number
  sellable: boolean
  closes_at: string | null
}

interface BidRow {
  id: string
  spot_id: string
  sponsor_id: string
  amount_pence: number
  deposit_pence: number
  hold_id: string | null
  status: Bid['status']
  created_at: string
}

interface SponsorRow {
  id: string
  name: string
  url: string | null
  logo_url: string | null
  /** See Sponsor.printName. Added by supabase/migrations/0002_print_name.sql. */
  print_name: boolean
  hidden: boolean
  contact_email?: string
  stripe_customer_id?: string | null
  created_at: string
}

interface SupporterRow {
  id: string
  tier_id: string
  name: string
  logo_url: string | null
  amount_pence: number
  hidden: boolean
  created_at: string
}

interface SettingsRow {
  goal_pence: number
  closes_at: string
  anti_snipe_minutes: number
  auction_closed: boolean
}

function toSponsor(r: SponsorRow): Sponsor {
  return {
    id: r.id,
    name: r.name,
    url: r.url,
    logoUrl: r.logo_url,
    // Defaulted rather than assumed present: a project still on migration 0001 has no such
    // column, and printing the name is the safe reading of a missing preference.
    printName: r.print_name ?? true,
    hidden: r.hidden,
    createdAt: r.created_at,
  }
}

function toSupporter(r: SupporterRow): Supporter {
  return {
    id: r.id,
    tierId: r.tier_id,
    name: r.name,
    logoUrl: r.logo_url,
    amount: r.amount_pence,
    hidden: r.hidden,
    createdAt: r.created_at,
  }
}

function toBid(r: BidRow): Bid {
  return {
    id: r.id,
    spotId: r.spot_id,
    sponsorId: r.sponsor_id,
    amount: r.amount_pence,
    depositAmount: r.deposit_pence,
    holdId: r.hold_id,
    status: r.status,
    createdAt: r.created_at,
  }
}

// ---------------------------------------------------------------------------
// Zone seeding
// ---------------------------------------------------------------------------

/**
 * Make sure `spots` holds a row per zone.
 *
 * src/lib/zones.ts is the single source of truth for the inventory, so the table is
 * derived from it rather than maintained by hand — adding a zone and deploying is enough.
 * Memoised per process, and an upsert, so it costs one cheap statement per cold start.
 *
 * `closes_at` is deliberately absent from the upsert payload: it holds per-spot anti-snipe
 * extensions, and rewriting it here would silently undo them on the next cold start.
 */
let seeded: Promise<void> | null = null

function ensureSpots(): Promise<void> {
  if (!seeded) {
    seeded = (async () => {
      const { error } = await sb()
        .from('spots')
        .upsert(
          ZONES.map((z) => ({
            zone_id: z.id,
            floor_pence: z.floorGBP * 100,
            sellable: z.sellable,
          })),
          { onConflict: 'zone_id' },
        )
      if (error) {
        // Don't cache a failure — the next call should retry rather than assume seeded.
        seeded = null
        fail('spot seeding', error)
      }
    })()
  }
  return seeded
}

async function settings(): Promise<SettingsRow> {
  const { data, error } = await sb()
    .from('settings')
    .select('goal_pence, closes_at, anti_snipe_minutes, auction_closed')
    .eq('id', 1)
    .single()
  if (error) fail('settings read', error)
  return data as SettingsRow
}

// ---------------------------------------------------------------------------
// Bidding
// ---------------------------------------------------------------------------

/**
 * Place a bid.
 *
 * Every rule lives in `place_bid()` rather than here, for the reason in that function's
 * comment: the read, the checks and the insert have to be one transaction or two
 * simultaneous bidders can both be told they won.
 */
export async function placeBid(input: PlaceBidInput): Promise<BidResult> {
  await ensureSpots()

  const { data, error } = await sb().rpc('place_bid', {
    p_spot_id: input.spotId,
    p_amount_pence: input.amount,
    p_sponsor_name: input.sponsorName ?? '',
    p_sponsor_url: input.sponsorUrl ?? null,
    p_logo_url: input.logoUrl ?? null,
    p_email: input.email ?? '',
    p_deposit_pence: depositForPence(input.amount),
    p_print_name: input.printName !== false,
    p_hold_id: input.holdId ?? null,
    p_stripe_customer_id: input.stripeCustomerId ?? null,
  })

  if (error) {
    // A unique-violation on bids_one_leader_per_spot means another bid landed between our
    // lock release and insert. Report it the way a slow bid should read, not as a crash.
    if (error.code === '23505' || error.code === '23P01') {
      return {
        ok: false,
        code: 'too_low',
        message: 'Someone bid at the same moment. Try again.',
      }
    }

    // The project is still on migration 0001, whose place_bid has no p_print_name. Retry
    // without it so bidding keeps working on a database that hasn't been migrated yet —
    // the print preference is simply not recorded until 0002 is applied.
    //
    // PGRST202 is "no function matching those arguments". Matched on that rather than on
    // the message text, which is not a stable contract.
    if (error.code === 'PGRST202') {
      console.warn(
        '[store] place_bid is missing arguments — apply supabase/migrations/0004_production.sql. ' +
          'Retrying without hold/customer ids; refunds may miss a bid recorded in this window.',
      )
      const legacy = await sb().rpc('place_bid', {
        p_spot_id: input.spotId,
        p_amount_pence: input.amount,
        p_sponsor_name: input.sponsorName ?? '',
        p_sponsor_url: input.sponsorUrl ?? null,
        p_logo_url: input.logoUrl ?? null,
        p_email: input.email ?? '',
        p_deposit_pence: depositForPence(input.amount),
        p_print_name: input.printName !== false,
      })
      if (legacy.error) fail('place_bid', legacy.error)
      return legacy.data as BidResult
    }

    fail('place_bid', error)
  }

  return data as BidResult
}

export async function attachHold(bidId: string, holdId: string): Promise<void> {
  const { error } = await sb().from('bids').update({ hold_id: holdId }).eq('id', bidId)
  if (error) fail('hold attach', error)
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getAuctionState(): Promise<AuctionState> {
  await ensureSpots()
  const client = sb()

  // One round trip each, in parallel. A join would save a trip but the zone list is 7
  // rows and the assembly below has to happen in TypeScript anyway, since ZONES — not the
  // table — decides ordering and which zones exist.
  const [spotsRes, bidsRes, sponsorsRes, supportersRes, cfg] = await Promise.all([
    client.from('spots').select('zone_id, floor_pence, sellable, closes_at'),
    client
      .from('bids')
      .select('id, spot_id, sponsor_id, amount_pence, deposit_pence, hold_id, status, created_at')
      .neq('status', 'void')
      .order('created_at', { ascending: false }),
    client.from('sponsors').select('*'),
    client
      .from('supporters')
      .select('id, tier_id, name, logo_url, amount_pence, hidden, created_at')
      .order('created_at', { ascending: false }),
    settings(),
  ])

  if (spotsRes.error) fail('spots read', spotsRes.error)
  if (bidsRes.error) fail('bids read', bidsRes.error)
  if (sponsorsRes.error) fail('sponsors read', sponsorsRes.error)
  if (supportersRes.error) fail('supporters read', supportersRes.error)

  const spotRows = new Map((spotsRes.data as SpotRow[]).map((r) => [r.zone_id, r]))
  const bids = (bidsRes.data as BidRow[]).map(toBid)
  const sponsors = new Map(
    (sponsorsRes.data as SponsorRow[]).map((r) => [r.id, toSponsor(r)]),
  )

  const now = Date.now()
  const increment: Pence = MIN_INCREMENT_GBP * 100

  const spots: SpotState[] = ZONES.map((zone) => {
    const row = spotRows.get(zone.id)
    const floor = row?.floor_pence ?? zone.floorGBP * 100
    const sellable = row?.sellable ?? zone.sellable
    const closesAt = row?.closes_at ?? cfg.closes_at

    const lead = bids.find(
      (b) => b.spotId === zone.id && (b.status === 'leading' || b.status === 'won'),
    )
    const sponsor = lead ? sponsors.get(lead.sponsorId) : undefined
    // Service role bypasses the sponsors_read RLS policy, so a takedown has to be honoured
    // here too. The policy still covers the anon-key path a browser would use.
    const visible = sponsor && !sponsor.hidden ? sponsor : undefined

    return {
      zoneId: zone.id,
      label: zone.label,
      blurb: zone.blurb,
      tier: zone.tier,
      sizeLabel: TIER_SIZE_CM[zone.tier],
      floor,
      sellable,
      reservedNote: zone.reservedNote,
      minNextBid: lead ? lead.amount + increment : floor,
      highBid: lead?.amount ?? null,
      bidCount: bids.filter((b) => b.spotId === zone.id).length,
      closesAt,
      closed: cfg.auction_closed || now >= Date.parse(closesAt),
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

  const supporters = (supportersRes.data as SupporterRow[])
    .map(toSupporter)
    .filter((s) => !s.hidden)

  const fromSpots = spots.reduce((sum, s) => sum + (s.highBid ?? 0), 0)
  const fromSupporters = supporters.reduce((sum, s) => sum + s.amount, 0)
  const raised = fromSpots + fromSupporters

  const openDeadlines = spots.filter((s) => !s.closed).map((s) => Date.parse(s.closesAt))
  const closesAt = openDeadlines.length
    ? new Date(Math.min(...openDeadlines)).toISOString()
    : cfg.closes_at

  return {
    spots,
    supporters,
    totals: {
      raised,
      goal: cfg.goal_pence,
      percent: cfg.goal_pence ? Math.round((raised / cfg.goal_pence) * 100) : 0,
      spotsSold: spots.filter((s) => s.highBid !== null).length,
      spotsTotal: spots.filter((s) => s.sellable).length,
      bidCount: bids.length,
    },
    closesAt,
    auctionClosed: cfg.auction_closed || openDeadlines.length === 0,
  }
}

export async function getBidHistory(
  spotId?: string,
  limit = 50,
): Promise<BidHistoryEntry[]> {
  const client = sb()
  let query = client
    .from('bids')
    .select('id, spot_id, amount_pence, status, created_at, sponsors(name, hidden)')
    .neq('status', 'void')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (spotId) query = query.eq('spot_id', spotId)

  const { data, error } = await query
  if (error) fail('bid history', error)

  type Embedded = { name: string; hidden: boolean }
  // PostgREST types a to-one embed as an array even though it returns a single object,
  // so accept either shape rather than asserting one and being wrong at runtime.
  type Row = Pick<BidRow, 'id' | 'spot_id' | 'amount_pence' | 'status' | 'created_at'> & {
    sponsors: Embedded | Embedded[] | null
  }

  return (data as unknown as Row[]).map((r) => {
    const zone = ZONES.find((z) => z.id === r.spot_id)
    const sponsor = Array.isArray(r.sponsors) ? r.sponsors[0] : r.sponsors
    return {
      id: r.id,
      spotId: r.spot_id,
      spotLabel: zone?.label ?? r.spot_id,
      amount: r.amount_pence,
      // Anonymised rather than dropped, so the bid count and price trail stay honest.
      sponsorName: sponsor && !sponsor.hidden ? sponsor.name : 'Withdrawn',
      status: r.status,
      createdAt: r.created_at,
    }
  })
}

// ---------------------------------------------------------------------------
// Supporters
// ---------------------------------------------------------------------------

export async function addSupporter(input: {
  tierId: string
  name: string
  logoUrl?: string | null
  email: string
}): Promise<{ ok: true; supporter: Supporter } | { ok: false; message: string }> {
  const tier = SUPPORTER_BY_ID[input.tierId]
  if (!tier) return { ok: false, message: 'Unknown supporter tier.' }
  if (!input.name?.trim()) return { ok: false, message: 'Enter a name.' }
  if (!input.email?.trim()) return { ok: false, message: 'Enter an email.' }

  const { data, error } = await sb()
    .from('supporters')
    .insert({
      tier_id: tier.id,
      name: input.name.trim().slice(0, 80),
      logo_url: tier.kind === 'logo' ? input.logoUrl?.trim() || null : null,
      amount_pence: tier.priceGBP * 100,
      contact_email: input.email.trim().toLowerCase(),
    })
    .select('id, tier_id, name, logo_url, amount_pence, hidden, created_at')
    .single()

  if (error) fail('supporter insert', error)
  return { ok: true, supporter: toSupporter(data as SupporterRow) }
}

// ---------------------------------------------------------------------------
// Payment events
// ---------------------------------------------------------------------------

/**
 * Record a payment event.
 *
 * Never throws: the ledger is an audit trail, not a precondition. A failed insert here
 * must not turn a completed release into a 500 that makes the caller retry a refund that
 * already happened. It logs instead, which is the same trade `/api/bids` makes around the
 * initial hold.
 */
export async function recordPaymentEvent(e: {
  bidId?: string | null
  kind: PaymentEventKind
  amount: Pence
  provider: string
  holdId: string | null
}): Promise<void> {
  const { error } = await sb().from('payment_events').insert({
    bid_id: e.bidId ?? null,
    kind: e.kind,
    amount_pence: e.amount,
    provider: e.provider,
    hold_id: e.holdId,
  })
  if (error) {
    console.error('[store] payment event not recorded:', error.message, e.kind, e.holdId)
  }
}

export async function listPaymentEvents(limit = 100): Promise<PaymentEventRow[]> {
  const { data, error } = await sb()
    .from('payment_events')
    .select('id, bid_id, kind, amount_pence, provider, hold_id, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) fail('payment events read', error)

  interface Row {
    id: string
    bid_id: string | null
    kind: PaymentEventRow['kind']
    amount_pence: number
    provider: string
    hold_id: string | null
    created_at: string
  }
  return (data as Row[]).map((r) => ({
    id: r.id,
    bidId: r.bid_id,
    kind: r.kind,
    amount: r.amount_pence,
    provider: r.provider,
    holdId: r.hold_id,
    createdAt: r.created_at,
  }))
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export async function listSponsorsForAdmin() {
  const client = sb()
  const [sponsorsRes, bidsRes] = await Promise.all([
    client
      .from('sponsors')
      .select('*')
      .order('created_at', { ascending: false }),
    client
      .from('bids')
      .select('id, spot_id, sponsor_id, amount_pence, deposit_pence, hold_id, status, created_at')
      .order('created_at', { ascending: false }),
  ])
  if (sponsorsRes.error) fail('admin sponsors read', sponsorsRes.error)
  if (bidsRes.error) fail('admin bids read', bidsRes.error)

  const bids = (bidsRes.data as BidRow[]).map(toBid)

  return (sponsorsRes.data as SponsorRow[]).map((row) => {
    const sponsor = toSponsor(row)
    const bid = bids.find((b) => b.sponsorId === sponsor.id)
    const zone = bid ? ZONES.find((z) => z.id === bid.spotId) : undefined
    return {
      ...sponsor,
      email: row.contact_email ?? '',
      spotId: bid?.spotId ?? null,
      spotLabel: zone?.label ?? null,
      amount: bid?.amount ?? 0,
      leading: bid?.status === 'leading' || bid?.status === 'won',
    }
  })
}

export async function setSponsorHidden(id: string, hidden: boolean): Promise<boolean> {
  const { data, error } = await sb()
    .from('sponsors')
    .update({ hidden })
    .eq('id', id)
    .select('id')
  if (error) fail('sponsor hide', error)
  return (data as unknown[]).length > 0
}

export async function setSupporterHidden(id: string, hidden: boolean): Promise<boolean> {
  const { data, error } = await sb()
    .from('supporters')
    .update({ hidden })
    .eq('id', id)
    .select('id')
  if (error) fail('supporter hide', error)
  return (data as unknown[]).length > 0
}

export async function getSettings() {
  const cfg = await settings()
  return {
    goal: cfg.goal_pence,
    closesAt: cfg.closes_at,
    antiSnipeMinutes: cfg.anti_snipe_minutes,
    auctionClosed: cfg.auction_closed,
  }
}

export async function updateSettings(patch: {
  closesAt?: string
  goal?: Pence
  auctionClosed?: boolean
}): Promise<SettingsResult> {
  const client = sb()
  const row: Record<string, unknown> = {}
  if (patch.closesAt) row.closes_at = patch.closesAt
  if (typeof patch.goal === 'number') row.goal_pence = patch.goal
  // auction_closed is deliberately not set here when closing — close_auction() owns that
  // flag so the flip and the promotion are one transaction. Re-opening is a plain update,
  // since it promotes nothing and owes nobody a capture.
  if (patch.auctionClosed === false) row.auction_closed = false

  if (Object.keys(row).length > 0) {
    const { error } = await client.from('settings').update(row).eq('id', 1)
    if (error) fail('settings update', error)
  }

  if (patch.closesAt) {
    // Clear per-spot extensions so a new global deadline actually applies.
    const { error } = await client
      .from('spots')
      .update({ closes_at: null })
      .not('closes_at', 'is', null)
    if (error) fail('deadline reset', error)
  }

  let won: WonBid[] = []
  if (patch.auctionClosed === true) {
    const { data, error } = await client.rpc('close_auction')
    if (error) {
      // Database still on migration 0002, which has no close_auction(). Fall back to the
      // two-step update so closing keeps working; deposits then need capturing by hand,
      // which the warning says, because silently collecting nothing is the worse failure.
      if (error.code === 'PGRST202') {
        console.warn(
          '[store] close_auction() is missing — apply supabase/migrations/0003_hold_lifecycle.sql. ' +
            'The auction will close, but winning deposits will not be captured automatically.',
        )
        const flag = await client.from('settings').update({ auction_closed: true }).eq('id', 1)
        if (flag.error) fail('close-out', flag.error)
        const promote = await client
          .from('bids')
          .update({ status: 'won' })
          .eq('status', 'leading')
        if (promote.error) fail('close-out', promote.error)
      } else {
        fail('close_auction', error)
      }
    } else {
      won = ((data as { won?: WonBid[] } | null)?.won ?? []) as WonBid[]
    }
  }

  return { settings: await getSettings(), won }
}

/** Winners as CSV, for handing to Kelme. */
export async function winnersCsv(): Promise<string> {
  const client = sb()
  const [bidsRes, sponsorsRes] = await Promise.all([
    client
      .from('bids')
      .select('spot_id, sponsor_id, amount_pence, status')
      .in('status', ['leading', 'won']),
    client.from('sponsors').select('*'),
  ])
  if (bidsRes.error) fail('csv bids read', bidsRes.error)
  if (sponsorsRes.error) fail('csv sponsors read', sponsorsRes.error)

  const sponsors = new Map(
    (sponsorsRes.data as SponsorRow[]).map((r) => [r.id, toSponsor(r)]),
  )
  const bids = bidsRes.data as Array<
    Pick<BidRow, 'spot_id' | 'sponsor_id' | 'amount_pence' | 'status'>
  >

  const rows = [
    [
      'spot',
      'tier',
      'sponsor',
      'email',
      'url',
      'logo_url',
      // The print shop needs this: it decides whether the name is set beneath the artwork.
      'print_name_under_logo',
      'amount_gbp',
      'status',
    ],
  ]
  for (const zone of ZONES) {
    const bid = bids.find((b) => b.spot_id === zone.id)
    if (!bid) continue
    const sponsor = sponsors.get(bid.sponsor_id)
    if (!sponsor || sponsor.hidden) continue
    const row = (sponsorsRes.data as SponsorRow[]).find((r) => r.id === sponsor.id)
    rows.push([
      zone.label,
      zone.tier,
      sponsor.name,
      row?.contact_email ?? '',
      sponsor.url ?? '',
      sponsor.logoUrl ?? '',
      // No logo means the name is the print, so it is always set.
      sponsor.logoUrl && !sponsor.printName ? 'no' : 'yes',
      (bid.amount_pence / 100).toFixed(2),
      bid.status,
    ])
  }
  return rows
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\n')
}

// ---------------------------------------------------------------------------
// Development helpers
// ---------------------------------------------------------------------------

/**
 * Wipe every auction row. Refuses in production — unlike the in-memory version, this one
 * destroys data that does not come back.
 */
export async function __resetDb(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to reset the database in production.')
  }
  const client = sb()
  // Order matters: bids reference sponsors and spots.
  //
  // The filter is `id not is null` rather than a `neq` sentinel: PostgREST needs *some*
  // filter on a delete, and comparing a uuid column against '' is rejected by Postgres
  // with `invalid input syntax for type uuid` (22P02). Every id is non-null, so this
  // matches every row.
  for (const table of ['payment_events', 'pending_payments', 'bids', 'sponsors', 'supporters']) {
    const { error } = await client.from(table).delete().not('id', 'is', null)
    // pending_payments arrives in 0004; a project still on 0003 has no such table.
    if (error && error.code !== 'PGRST205' && error.code !== '42P01') fail(`${table} reset`, error)
  }
  const { error: rateErr } = await client.from('rate_limits').delete().not('key', 'is', null)
  if (rateErr && rateErr.code !== 'PGRST205' && rateErr.code !== '42P01') {
    fail('rate_limits reset', rateErr)
  }
  const { error } = await client
    .from('settings')
    .update({
      goal_pence: CAMPAIGN.goalGBP * 100,
      closes_at: CAMPAIGN.defaultClosesAt,
      anti_snipe_minutes: CAMPAIGN.antiSnipeMinutes,
      auction_closed: false,
    })
    .eq('id', 1)
  if (error) fail('settings reset', error)

  const { error: spotErr } = await client
    .from('spots')
    .update({ closes_at: null })
    .not('closes_at', 'is', null)
  if (spotErr) fail('spot reset', spotErr)
}

/** Seed plausible bids for demoing. */
export async function seedDemoData(): Promise<void> {
  await __resetDb()
  await ensureSpots()

  await updateSettings({
    closesAt: new Date(Date.now() + 4 * 864e5).toISOString(),
  })

  const demo: Array<[string, string, number]> = [
    ['chest-centre', 'Chengdu Hotpot House', 24000],
    ['chest-centre', 'Jinli Coffee Co.', 31000],
    ['back-lower', 'Sichuan Noodle Bar', 18500],
    ['sleeve-left', 'Bubble Tea Lab', 2600],
    ['flank-left', 'Panda Print Shop', 1400],
    ['nape', 'Anon Alum', 900],
  ]
  // Sequential, through the real bid path, so the seeded data obeys the same rules as
  // live data — including the escalating bids on chest-centre.
  for (const [spotId, name, amount] of demo) {
    await placeBid({
      spotId,
      amount,
      sponsorName: name,
      email: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.com`,
    })
  }

  await addSupporter({ tierId: 'name', name: "Wei's family", email: 'a@example.com' })
  await addSupporter({ tierId: 'logo', name: 'BDS Alumni 2019', email: 'b@example.com' })
  await addSupporter({ tierId: 'name', name: 'Harrison', email: 'c@example.com' })
}

export async function listSupportersForAdmin() {
  const { data, error } = await sb()
    .from('supporters')
    .select('id, tier_id, name, logo_url, amount_pence, hidden, created_at, contact_email')
    .order('created_at', { ascending: false })
  if (error) fail('admin supporters read', error)
  return (data as Array<SupporterRow & { contact_email?: string }>).map((r) => ({
    id: r.id,
    tierId: r.tier_id,
    name: r.name,
    email: r.contact_email ?? '',
    logoUrl: r.logo_url,
    amount: r.amount_pence,
    hidden: r.hidden,
    createdAt: r.created_at,
  }))
}

export async function getBidByHoldId(holdId: string): Promise<Bid | null> {
  const { data, error } = await sb()
    .from('bids')
    .select('id, spot_id, sponsor_id, amount_pence, deposit_pence, hold_id, status, created_at')
    .eq('hold_id', holdId)
    .maybeSingle()
  if (error) fail('bid by hold', error)
  return data ? toBid(data as BidRow) : null
}

export async function createPendingPayment(input: {
  paymentIntentId: string
  kind: PendingPayment['kind']
  payload: PendingPayload
}): Promise<PendingPayment> {
  const { data, error } = await sb()
    .from('pending_payments')
    .insert({
      payment_intent_id: input.paymentIntentId,
      kind: input.kind,
      payload: input.payload,
      status: 'pending',
    })
    .select('id, payment_intent_id, kind, payload, status, created_at')
    .single()
  if (error) fail('pending insert', error)
  const row = data as {
    id: string
    payment_intent_id: string
    kind: PendingPayment['kind']
    payload: PendingPayload
    status: PendingStatus
    created_at: string
  }
  return {
    id: row.id,
    paymentIntentId: row.payment_intent_id,
    kind: row.kind,
    payload: row.payload,
    status: row.status,
    createdAt: row.created_at,
  }
}

export async function getPendingByIntent(
  paymentIntentId: string,
): Promise<PendingPayment | null> {
  const { data, error } = await sb()
    .from('pending_payments')
    .select('id, payment_intent_id, kind, payload, status, created_at')
    .eq('payment_intent_id', paymentIntentId)
    .maybeSingle()
  if (error) fail('pending read', error)
  if (!data) return null
  const row = data as {
    id: string
    payment_intent_id: string
    kind: PendingPayment['kind']
    payload: PendingPayload
    status: PendingStatus
    created_at: string
  }
  return {
    id: row.id,
    paymentIntentId: row.payment_intent_id,
    kind: row.kind,
    payload: row.payload,
    status: row.status,
    createdAt: row.created_at,
  }
}

export async function markPending(
  paymentIntentId: string,
  status: PendingStatus,
): Promise<PendingPayment | null> {
  const { data, error } = await sb()
    .from('pending_payments')
    .update({ status })
    .eq('payment_intent_id', paymentIntentId)
    .select('id, payment_intent_id, kind, payload, status, created_at')
    .maybeSingle()
  if (error) fail('pending update', error)
  if (!data) return null
  const row = data as {
    id: string
    payment_intent_id: string
    kind: PendingPayment['kind']
    payload: PendingPayload
    status: PendingStatus
    created_at: string
  }
  return {
    id: row.id,
    paymentIntentId: row.payment_intent_id,
    kind: row.kind,
    payload: row.payload,
    status: row.status,
    createdAt: row.created_at,
  }
}

export async function consumeRateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  const { data, error } = await sb().rpc('consume_rate_limit', {
    p_key: key,
    p_max: max,
    p_window_seconds: Math.max(1, Math.round(windowMs / 1000)),
  })
  if (error) {
    if (error.code === 'PGRST202') {
      console.warn(
        '[store] consume_rate_limit() is missing — apply supabase/migrations/0004_production.sql.',
      )
      return true
    }
    fail('rate limit', error)
  }
  return data === true
}

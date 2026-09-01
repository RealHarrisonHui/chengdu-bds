/** Shared shapes between the store, the API routes and the client. */

import type { Tier } from './zones'

/** All money is integer pence. Never floats. */
export type Pence = number

export interface Sponsor {
  id: string
  name: string
  url: string | null
  /** Public URL of the uploaded logo, or null for a name-only entry. */
  logoUrl: string | null
  /**
   * Print `name` beneath the logo on the kit.
   *
   * False when the sponsor's artwork already spells out their brand, in which case the
   * logo prints alone at full size. Stored rather than inferred, because it is the
   * sponsor's own judgement about their artwork and it decides what gets printed.
   *
   * Irrelevant when `logoUrl` is null — the name is drawn on its own regardless.
   */
  printName: boolean
  /** Hidden by an admin: stays in the data, vanishes from the kit and the page. */
  hidden: boolean
  createdAt: string
}

export interface Bid {
  id: string
  spotId: string
  sponsorId: string
  amount: Pence
  depositAmount: Pence
  /** Provider charge reference (Stripe PaymentIntent id, or `mock_…`). */
  holdId: string | null
  status: 'leading' | 'outbid' | 'won' | 'void'
  createdAt: string
}

export interface Supporter {
  id: string
  tierId: string
  name: string
  logoUrl: string | null
  amount: Pence
  hidden: boolean
  createdAt: string
}

/** A spot's live auction state, joined with its zone definition for the client. */
export interface SpotState {
  zoneId: string
  label: string
  blurb: string
  tier: Tier
  sizeLabel: string
  floor: Pence
  sellable: boolean
  reservedNote?: string
  /** Minimum acceptable next bid. */
  minNextBid: Pence
  highBid: Pence | null
  bidCount: number
  closesAt: string
  closed: boolean
  /** Leading sponsor, unless hidden by an admin. */
  leader: {
    sponsorId: string
    name: string
    url: string | null
    logoUrl: string | null
    /** Whether `name` is printed under the logo. See Sponsor.printName. */
    printName: boolean
  } | null
}

export interface AuctionState {
  spots: SpotState[]
  supporters: Supporter[]
  totals: {
    /** Sum of leading bids plus supporter payments. */
    raised: Pence
    goal: Pence
    percent: number
    spotsSold: number
    spotsTotal: number
    bidCount: number
  }
  /** Earliest remaining deadline, for the headline countdown. */
  closesAt: string
  auctionClosed: boolean
}

/**
 * A payment that has stopped being the live one and is owed an action.
 *
 * Returned by the store rather than acted on there: the store deliberately knows nothing
 * about the payment provider, and the status change has to happen inside the same lock as
 * the bid insert. So the store reports what changed and the route settles it.
 *
 * `holdId` is the provider charge id. It is null only on a bid that was recorded before
 * a charge was attached — the old insert-then-hold path. The live path passes the id into
 * `place_bid`, so an outbid row always has something to refund.
 */
export interface DisplacedHold {
  bidId: string
  holdId: string | null
  /** The deposit that was charged, in pence. */
  amount: Pence
  /** Full bid amount, when known. Used in the outbid email. */
  totalAmount?: Pence
  email?: string | null
  name?: string | null
}

/** A bid just promoted to won. Carries enough to invoice the remaining 80%. */
export interface WonBid extends DisplacedHold {
  totalAmount: Pence
  spotId: string
  customerId?: string | null
}

export interface BidResultOk {
  ok: true
  bid: Bid
  /** Set when the bid pushed this spot's deadline out. */
  extendedTo?: string
  /**
   * The bid this one outbid, if any. Its deposit is now owed a refund.
   *
   * Absent rather than null on a database still on migration 0002, whose `place_bid` does
   * not report it — see src/lib/store/supabase.ts.
   */
  displaced?: DisplacedHold | null
}

export type PaymentEventKind = 'charge' | 'refund' | 'invoice'

export type PendingKind = 'bid' | 'supporter'

export type PendingStatus = 'pending' | 'consumed' | 'refunded'

export interface BidPendingPayload {
  kind: 'bid'
  spotId: string
  amountPence: Pence
  sponsorName: string
  email: string
  sponsorUrl: string | null
  logoUrl: string
  printName: boolean
  customerId: string | null
}

export interface SupporterPendingPayload {
  kind: 'supporter'
  tierId: string
  name: string
  email: string
  logoUrl: string | null
  customerId: string | null
}

export type PendingPayload = BidPendingPayload | SupporterPendingPayload

export interface PendingPayment {
  id: string
  paymentIntentId: string
  kind: PendingKind
  payload: PendingPayload
  status: PendingStatus
  createdAt: string
}

export interface BidResultErr {
  ok: false
  code:
    | 'not_found'
    | 'not_sellable'
    | 'closed'
    | 'too_low'
    | 'invalid'
    | 'rate_limited'
  message: string
  /** Present on too_low, so the client can show the real minimum. */
  minNextBid?: Pence
}

export type BidResult = BidResultOk | BidResultErr

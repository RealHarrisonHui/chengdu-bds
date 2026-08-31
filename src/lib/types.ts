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
  /** Mock payment hold reference. */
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

export interface BidResultOk {
  ok: true
  bid: Bid
  /** Set when the bid pushed this spot's deadline out. */
  extendedTo?: string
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
